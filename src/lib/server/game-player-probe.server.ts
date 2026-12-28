/**
 * Multi-protocol live game server player-count prober (zero external dependencies).
 * Used by SparrowX Auto-Hibernate to safely stop servers that have 0 players online.
 * Never returns `0` on network errors or unsupported protocols (returns `null` instead),
 * so unreachable or custom-protocol servers are never falsely hibernated.
 */
import dgram from "node:dgram";
import dns from "node:dns/promises";
import net from "node:net";

export interface PlayerProbeResult {
  ok: boolean;
  protocol?: "mc-java" | "mc-bedrock" | "source-a2s" | "samp";
  playersOnline: number | null;
}

const RAKNET_MAGIC = Buffer.from("00ffff00fefefefefdfdfdfd12345678", "hex");

function writeVarInt(value: number): Buffer {
  const bytes: number[] = [];
  let v = value >>> 0;
  do {
    let temp = v & 0x7f;
    v >>>= 7;
    if (v !== 0) temp |= 0x80;
    bytes.push(temp);
  } while (v !== 0);
  return Buffer.from(bytes);
}

function readVarInt(buf: Buffer, offset: number): { value: number; nextOffset: number } | null {
  let numRead = 0;
  let result = 0;
  while (offset + numRead < buf.length && numRead < 5) {
    const byte = buf[offset + numRead]!;
    result |= (byte & 0x7f) << (7 * numRead);
    numRead += 1;
    if ((byte & 0x80) === 0) {
      return { value: result, nextOffset: offset + numRead };
    }
  }
  return null;
}

function parseAddress(host: string, port: number): { host: string; port: number } | null {
  const cleanHost = host.trim();
  if (!cleanHost || !Number.isInteger(port) || port <= 0 || port > 65535) return null;
  return { host: cleanHost, port };
}

/**
 * Minecraft Java Edition Server List Ping (TCP).
 */
export async function probeMinecraftJavaPlayers(
  host: string,
  port: number,
  timeoutMs = 2500,
): Promise<PlayerProbeResult> {
  const addr = parseAddress(host, port);
  if (!addr) return { ok: false, playersOnline: null };

  return await new Promise<PlayerProbeResult>((resolve) => {
    let settled = false;
    const finish = (res: PlayerProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(res);
    };

    const socket = net.createConnection({ host: addr.host, port: addr.port });
    const chunks: Buffer[] = [];
    let totalLen = 0;

    const timer = setTimeout(() => finish({ ok: false, playersOnline: null }), timeoutMs);

    socket.on("error", () => finish({ ok: false, playersOnline: null }));
    socket.on("close", () => finish({ ok: false, playersOnline: null }));

    socket.on("connect", () => {
      const hostBuf = Buffer.from(addr.host, "utf8");
      const portBuf = Buffer.allocUnsafe(2);
      portBuf.writeUInt16BE(addr.port, 0);
      const handshakeBody = Buffer.concat([
        writeVarInt(0x00),
        writeVarInt(765),
        writeVarInt(hostBuf.length),
        hostBuf,
        portBuf,
        writeVarInt(1),
      ]);
      const handshakePacket = Buffer.concat([writeVarInt(handshakeBody.length), handshakeBody]);
      const statusRequest = Buffer.from([0x01, 0x00]);
      socket.write(Buffer.concat([handshakePacket, statusRequest]));
    });

    socket.on("data", (chunk) => {
      chunks.push(chunk);
      totalLen += chunk.length;
      if (totalLen > 128 * 1024) {
        finish({ ok: false, playersOnline: null });
        return;
      }
      const buf = Buffer.concat(chunks, totalLen);
      const pktLen = readVarInt(buf, 0);
      if (!pktLen || buf.length < pktLen.nextOffset + pktLen.value) return;
      const pktId = readVarInt(buf, pktLen.nextOffset);
      if (!pktId || pktId.value !== 0x00) {
        finish({ ok: false, playersOnline: null });
        return;
      }
      const jsonLen = readVarInt(buf, pktId.nextOffset);
      if (!jsonLen || buf.length < jsonLen.nextOffset + jsonLen.value) return;
      try {
        const jsonStr = buf.subarray(jsonLen.nextOffset, jsonLen.nextOffset + jsonLen.value).toString("utf8");
        const parsed = JSON.parse(jsonStr) as { players?: { online?: unknown } };
        const online = Number(parsed?.players?.online);
        if (Number.isFinite(online) && online >= 0) {
          finish({ ok: true, protocol: "mc-java", playersOnline: Math.floor(online) });
          return;
        }
      } catch {
        // invalid JSON
      }
      finish({ ok: false, playersOnline: null });
    });
  });
}

/**
 * Minecraft Bedrock / PocketMine-MP RakNet Unconnected Ping (UDP).
 */
export async function probeMinecraftBedrockPlayers(
  host: string,
  port: number,
  timeoutMs = 2500,
): Promise<PlayerProbeResult> {
  const addr = parseAddress(host, port);
  if (!addr) return { ok: false, playersOnline: null };

  return await new Promise<PlayerProbeResult>((resolve) => {
    let settled = false;
    const socket = dgram.createSocket("udp4");
    const finish = (res: PlayerProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.close();
      } catch {
        // ignore
      }
      resolve(res);
    };

    const timer = setTimeout(() => finish({ ok: false, playersOnline: null }), timeoutMs);
    socket.on("error", () => finish({ ok: false, playersOnline: null }));
    socket.on("message", (msg) => {
      if (msg.length < 35 || msg[0] !== 0x1c) return;
      const strLen = msg.readUInt16BE(33);
      if (msg.length < 35 + strLen) return;
      const raw = msg.subarray(35, 35 + strLen).toString("utf8");
      const parts = raw.split(";");
      const online = Number(parts[4]);
      if (Number.isFinite(online) && online >= 0) {
        finish({ ok: true, protocol: "mc-bedrock", playersOnline: Math.floor(online) });
      } else {
        finish({ ok: false, playersOnline: null });
      }
    });

    const packet = Buffer.allocUnsafe(33);
    packet[0] = 0x01;
    packet.writeBigInt64BE(BigInt(Date.now()), 1);
    RAKNET_MAGIC.copy(packet, 9);
    packet.writeBigInt64BE(BigInt(0x12345678), 25);
    socket.send(packet, addr.port, addr.host, (err) => {
      if (err) finish({ ok: false, playersOnline: null });
    });
  });
}

/**
 * Valve Source / GoldSrc A2S_INFO query (UDP, handles 0x41 challenge).
 */
export async function probeSourceA2sPlayers(
  host: string,
  port: number,
  timeoutMs = 2500,
): Promise<PlayerProbeResult> {
  const addr = parseAddress(host, port);
  if (!addr) return { ok: false, playersOnline: null };

  const basePayload = Buffer.concat([
    Buffer.from([0xff, 0xff, 0xff, 0xff, 0x54]),
    Buffer.from("Source Engine Query\0", "ascii"),
  ]);

  return await new Promise<PlayerProbeResult>((resolve) => {
    let settled = false;
    let challengeSent = false;
    const socket = dgram.createSocket("udp4");
    const finish = (res: PlayerProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.close();
      } catch {
        // ignore
      }
      resolve(res);
    };

    const timer = setTimeout(() => finish({ ok: false, playersOnline: null }), timeoutMs);
    socket.on("error", () => finish({ ok: false, playersOnline: null }));
    socket.on("message", (msg) => {
      if (msg.length < 6) return;
      const header = msg[4];
      if (header === 0x41 && msg.length >= 9 && !challengeSent) {
        challengeSent = true;
        const challenge = msg.subarray(5, 9);
        socket.send(Buffer.concat([basePayload, challenge]), addr.port, addr.host, (err) => {
          if (err) finish({ ok: false, playersOnline: null });
        });
        return;
      }
      if (header !== 0x49) return;
      let offset = 6; // skip header(5) + protocol(1)
      // skip 4 null-terminated strings: name, map, folder, game
      for (let i = 0; i < 4; i += 1) {
        const end = msg.indexOf(0, offset);
        if (end < 0) {
          finish({ ok: false, playersOnline: null });
          return;
        }
        offset = end + 1;
      }
      // skip 2-byte Steam AppID
      if (offset + 3 > msg.length) {
        finish({ ok: false, playersOnline: null });
        return;
      }
      const players = msg[offset + 2];
      if (typeof players === "number" && players >= 0) {
        finish({ ok: true, protocol: "source-a2s", playersOnline: players });
      } else {
        finish({ ok: false, playersOnline: null });
      }
    });

    socket.send(basePayload, addr.port, addr.host, (err) => {
      if (err) finish({ ok: false, playersOnline: null });
    });
  });
}

/**
 * SA-MP / open.mp UDP `i` info query.
 */
export async function probeSampPlayers(
  host: string,
  port: number,
  timeoutMs = 2500,
): Promise<PlayerProbeResult> {
  const addr = parseAddress(host, port);
  if (!addr) return { ok: false, playersOnline: null };

  let ipv4 = net.isIPv4(addr.host) ? addr.host : "";
  if (!ipv4) {
    try {
      const resolved = await dns.lookup(addr.host, { family: 4 });
      ipv4 = resolved.address;
    } catch {
      return { ok: false, playersOnline: null };
    }
  }
  const octets = ipv4.split(".").map((x) => Number(x));
  if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return { ok: false, playersOnline: null };
  }

  const packet = Buffer.allocUnsafe(11);
  packet.write("SAMP", 0, "ascii");
  packet[4] = octets[0]!;
  packet[5] = octets[1]!;
  packet[6] = octets[2]!;
  packet[7] = octets[3]!;
  packet.writeUInt16LE(addr.port, 8);
  packet[10] = "i".charCodeAt(0);

  return await new Promise<PlayerProbeResult>((resolve) => {
    let settled = false;
    const socket = dgram.createSocket("udp4");
    const finish = (res: PlayerProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.close();
      } catch {
        // ignore
      }
      resolve(res);
    };

    const timer = setTimeout(() => finish({ ok: false, playersOnline: null }), timeoutMs);
    socket.on("error", () => finish({ ok: false, playersOnline: null }));
    socket.on("message", (msg) => {
      if (msg.length < 14 || msg.subarray(0, 4).toString("ascii") !== "SAMP") return;
      const players = msg.readUInt16LE(12);
      finish({ ok: true, protocol: "samp", playersOnline: players });
    });

    socket.send(packet, addr.port, ipv4, (err) => {
      if (err) finish({ ok: false, playersOnline: null });
    });
  });
}

/**
 * Probes a running game server's live player count, choosing the most likely
 * protocol order from an optional egg/plan hint.
 */
export async function probeGameServerPlayers(params: {
  host: string;
  port: number;
  hint?: string | undefined;
  timeoutMs?: number | undefined;
}): Promise<PlayerProbeResult> {
  const hint = (params.hint || "").toLowerCase();
  const timeoutMs = params.timeoutMs ?? 2000;

  type ProbeFn = (h: string, p: number, t: number) => Promise<PlayerProbeResult>;
  let order: ProbeFn[];

  if (/bedrock|pocketmine|nukkit|pmmp/.test(hint)) {
    order = [probeMinecraftBedrockPlayers, probeMinecraftJavaPlayers];
  } else if (/sa-?mp|open\.?mp/.test(hint)) {
    order = [probeSampPlayers, probeSourceA2sPlayers];
  } else if (/cs\s*1\.?6|counter-?strike|source|hl|garry|tf2|l4d|valheim|rust|ark/.test(hint)) {
    order = [probeSourceA2sPlayers, probeMinecraftJavaPlayers];
  } else if (/paper|purpur|spigot|vanilla|minecraft|mc\b|waterfall|velocity|bungee/.test(hint)) {
    order = [probeMinecraftJavaPlayers, probeMinecraftBedrockPlayers];
  } else {
    order = [
      probeMinecraftJavaPlayers,
      probeMinecraftBedrockPlayers,
      probeSourceA2sPlayers,
      probeSampPlayers,
    ];
  }

  for (const fn of order) {
    const res = await fn(params.host, params.port, timeoutMs);
    if (res.ok && res.playersOnline !== null) return res;
  }
  return { ok: false, playersOnline: null };
}
