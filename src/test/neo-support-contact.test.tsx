import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import {
  NeoSupportAssistant,
  openNeoSupportAssistant,
} from "@/services/support/components/NeoSupportAssistant";

describe("NeoSupportAssistant (contact-only WhatsApp & Discord card)", () => {
  it("renders Neo mascot launcher and opens direct WhatsApp and Discord buttons with no chat or ticket UI", () => {
    render(<NeoSupportAssistant />);

    const launcher = screen.getByRole("button", { name: /Contact SparrowX Support/i });
    const mascotImg = launcher.querySelector("img");
    expect(mascotImg?.getAttribute("src")).toBe("/mascot/neo-hero.webp");

    fireEvent.click(launcher);

    const whatsappLink = screen.getByRole("link", { name: /WhatsApp Support/i });
    const discordLink = screen.getByRole("link", { name: /Discord Support/i });

    expect(whatsappLink.getAttribute("href")).toContain("https://wa.me/919025056678");
    expect(discordLink.getAttribute("href")).toBe("https://discord.gg/JutnArETVD");

    // Ensure removed chat/ticket UI and legacy mascot text are completely gone
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByText(/Ask Neo/i)).toBeNull();
    expect(screen.queryByText(/Ticket/i)).toBeNull();
    expect(screen.queryByText(/Live Web Chat/i)).toBeNull();

    // Closing returns to the launcher
    fireEvent.click(screen.getByRole("button", { name: /Close support contact/i }));
    expect(screen.getByRole("button", { name: /Contact SparrowX Support/i })).toBeDefined();
  });

  it("opens via openNeoSupportAssistant event and encodes the message in the WhatsApp link", () => {
    render(<NeoSupportAssistant />);

    act(() => {
      openNeoSupportAssistant("Need help with server");
    });

    const whatsappLink = screen.getByRole("link", { name: /WhatsApp Support/i });
    const href = whatsappLink.getAttribute("href") || "";
    expect(href).toContain("https://wa.me/919025056678");
    expect(href).toContain(encodeURIComponent("Need help with server"));
  });
});
