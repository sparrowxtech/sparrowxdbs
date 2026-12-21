"use strict";
(self["rspackChunksparrowx_reels"] = self["rspackChunksparrowx_reels"] || []).push([[6856], {
123(__unused_rspack___webpack_module__, __webpack_exports__, __webpack_require__) {
__webpack_require__.r(__webpack_exports__);
/* import */ var _index_jax6y7mf_mjs__rspack_import_0 = __webpack_require__(2640);
/* import */ var _index_8p04sssx_mjs__rspack_import_1 = __webpack_require__(6359);
/* import */ var _index_wxhvgv2s_mjs__rspack_import_4 = __webpack_require__(8197);
/* import */ var _index_4fvp93ps_mjs__rspack_import_3 = __webpack_require__(4075);
/* import */ var remotion__rspack_import_2 = __webpack_require__(3947);





// src/film-burn.ts


// src/film-burn-webgpu-shader.ts
var FILM_BURN_WEBGPU_SHADER = `
${_index_jax6y7mf_mjs__rspack_import_0/* .WEBGPU_SINGLE_PASS_VERTEX */.fH}
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var sourceSampler: sampler;
@group(0) @binding(2) var<uniform> params: Params;

struct Params { size: vec2f, progress: f32, seed: u32, center: vec2f, }
fn lattice(point: vec3i, seed: u32) -> f32 {
  let p = bitcast<vec3u>(point);
  var h = (p.x * 0x27d4eb2du) ^ (p.y * 0x165667b1u) ^ (p.z * 0x9e3779b9u) ^ (seed * 0x85ebca6bu);
  h ^= h >> 15u; h *= 0x2c1b3c6du; h ^= h >> 12u; h *= 0x297a2d39u; h ^= h >> 15u;
  return f32(h & 65535u) / 65535.0;
}
fn valueNoise(point: vec3f, seed: u32) -> f32 {
  let cell = vec3i(floor(point));
  let t = fract(point);
  let fade = t * t * t * (t * (t * 6.0 - vec3f(15.0)) + vec3f(10.0));
  let lower = mix(mix(lattice(cell,seed),lattice(cell+vec3i(1,0,0),seed),fade.x),mix(lattice(cell+vec3i(0,1,0),seed),lattice(cell+vec3i(1,1,0),seed),fade.x),fade.y);
  let upper = mix(mix(lattice(cell+vec3i(0,0,1),seed),lattice(cell+vec3i(1,0,1),seed),fade.x),mix(lattice(cell+vec3i(0,1,1),seed),lattice(cell+vec3i(1,1,1),seed),fade.x),fade.y);
  return mix(lower,upper,fade.z);
}
@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {
  let color = textureSampleLevel(source,sourceSampler,input.uv,0);
  if (params.progress <= 0.0 || color.a == 0.0) { return color; }
  if (params.progress >= 1.0) { return vec4f(0); }
  let pixel = input.uv * params.size;
  let distanceFromCenter = length(pixel-params.center*params.size)/max(length(params.size),1.0);
  var noise = 0.0; var amplitude = 1.0; var frequency = 1.0;
  for(var octave=0;octave<4;octave++) {
    noise += valueNoise(vec3f(pixel/60.0*frequency,f32(octave)*7.31),params.seed+17u+u32(octave))*amplitude;
    amplitude *= 0.5; frequency *= 2.0;
  }
  noise /= 1.875;
  let field = noise*0.65+(1.0-min(distanceFromCenter,1.0))*0.35;
  let threshold = 1.0-params.progress*1.25;
  let band = 0.12*min(params.progress*10.0,1.0);
  if(field>threshold+band) { return vec4f(0); }
  if(field<=threshold-band*2.0) { return color; }
  let scorch = smoothstep(threshold-band*2.0,threshold,field);
  let hot = smoothstep(threshold,threshold+band,field);
  var rgb = color.rgb/color.a*(1.0-scorch*0.85);
  rgb = vec3f(rgb.r+(1.0-rgb.r)*hot*0.9,rgb.g+(0.45-rgb.g)*hot*0.9,rgb.b*(1.0-hot));
  let alpha = color.a*(1.0-hot*0.6);
  return vec4f(rgb*alpha,alpha);
}

`;

// src/film-burn.ts
var { createEffect } = remotion__rspack_import_2.Internals;
var DEFAULT_PROGRESS = 0;
var DEFAULT_CENTER = [0.5, 0.5];
var DEFAULT_SEED = 0;
var filmBurnSchema = {
  progress: {
    type: "number",
    min: 0,
    max: 1,
    step: 0.01,
    default: DEFAULT_PROGRESS,
    description: "Progress",
    hiddenFromList: false
  },
  center: {
    type: "uv-coordinate",
    min: 0,
    max: 1,
    step: 0.01,
    default: DEFAULT_CENTER,
    description: "Center"
  },
  seed: {
    type: "number",
    min: 0,
    max: 4294967295,
    step: 1,
    integer: true,
    default: DEFAULT_SEED,
    description: "Seed",
    hiddenFromList: false
  }
};
var resolve = (params) => ({
  progress: params.progress ?? DEFAULT_PROGRESS,
  center: params.center ?? DEFAULT_CENTER,
  seed: params.seed ?? DEFAULT_SEED
});
var validateFilmBurnParams = (params) => {
  (0,_index_4fvp93ps_mjs__rspack_import_3/* .assertEffectParamsObject */.db)(params, "Film burn");
  (0,_index_wxhvgv2s_mjs__rspack_import_4/* .assertOptionalFiniteNumber */.FC)(params.progress, "progress");
  (0,_index_wxhvgv2s_mjs__rspack_import_4/* .assertOptionalFiniteNumber */.FC)(params.seed, "seed");
  if (params.center !== undefined) {
    if (!Array.isArray(params.center) || params.center.length !== 2) {
      throw new TypeError('"center" must be a [number, number] tuple');
    }
    (0,_index_4fvp93ps_mjs__rspack_import_3/* .assertRequiredFiniteNumber */.c1)(params.center[0], "center[0]");
    (0,_index_4fvp93ps_mjs__rspack_import_3/* .assertRequiredFiniteNumber */.c1)(params.center[1], "center[1]");
    (0,_index_wxhvgv2s_mjs__rspack_import_4/* .validateUnitInterval */.yk)(params.center[0], "center[0]");
    (0,_index_wxhvgv2s_mjs__rspack_import_4/* .validateUnitInterval */.yk)(params.center[1], "center[1]");
  }
  const r = resolve(params);
  (0,_index_wxhvgv2s_mjs__rspack_import_4/* .validateUnitInterval */.yk)(r.progress, "progress");
  if (!Number.isInteger(r.seed) || r.seed < 0 || r.seed > 4294967295) {
    throw new TypeError('"seed" must be an unsigned 32-bit integer');
  }
};
var FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSource;
uniform vec2 uResolution;
uniform float uProgress;
uniform vec2 uCenter;
uniform uint uSeed;

float lattice(ivec3 point, uint seed) {
	uvec3 p = uvec3(point);
	uint h = p.x * 0x27d4eb2du ^ p.y * 0x165667b1u
		^ p.z * 0x9e3779b9u ^ seed * 0x85ebca6bu;
	h ^= h >> 15;
	h *= 0x2c1b3c6du;
	h ^= h >> 12;
	h *= 0x297a2d39u;
	h ^= h >> 15;
	return float(h & 65535u) / 65535.0;
}

float valueNoise(vec3 point, uint seed) {
	ivec3 cell = ivec3(floor(point));
	vec3 t = fract(point);
	vec3 fade = t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
	float lower = mix(
		mix(lattice(cell, seed), lattice(cell + ivec3(1, 0, 0), seed), fade.x),
		mix(lattice(cell + ivec3(0, 1, 0), seed), lattice(cell + ivec3(1, 1, 0), seed), fade.x),
		fade.y
	);
	float upper = mix(
		mix(lattice(cell + ivec3(0, 0, 1), seed), lattice(cell + ivec3(1, 0, 1), seed), fade.x),
		mix(lattice(cell + ivec3(0, 1, 1), seed), lattice(cell + ivec3(1, 1, 1), seed), fade.x),
		fade.y
	);
	return mix(lower, upper, fade.z);
}

void main() {
	vec4 source = texture(uSource, vUv);
	if (uProgress <= 0.0 || source.a == 0.0) {
		fragColor = source;
		return;
	}
	if (uProgress >= 1.0) {
		fragColor = vec4(0.0);
		return;
	}

	vec2 pixel = vec2(vUv.x, 1.0 - vUv.y) * uResolution;
	float distanceFromCenter = length(pixel - uCenter * uResolution)
		/ max(length(uResolution), 1.0);
	float noise = 0.0;
	float amplitude = 1.0;
	float frequency = 1.0;
	for (int octave = 0; octave < 4; octave++) {
		noise += valueNoise(
			vec3(pixel / 60.0 * frequency, float(octave) * 7.31),
			uSeed + 17u + uint(octave)
		) * amplitude;
		amplitude *= 0.5;
		frequency *= 2.0;
	}
	noise /= 1.875;
	float field = noise * 0.65 + (1.0 - min(distanceFromCenter, 1.0)) * 0.35;
	float threshold = 1.0 - uProgress * 1.25;
	float band = 0.12 * min(uProgress * 10.0, 1.0);
	if (field > threshold + band) {
		fragColor = vec4(0.0);
		return;
	}
	if (field <= threshold - band * 2.0) {
		fragColor = source;
		return;
	}

	float scorch = smoothstep(threshold - band * 2.0, threshold, field);
	float hot = smoothstep(threshold, threshold + band, field);
	vec3 color = source.rgb / source.a * (1.0 - scorch * 0.85);
	color = vec3(
		color.r + (1.0 - color.r) * hot * 0.9,
		color.g + (0.45 - color.g) * hot * 0.9,
		color.b * (1.0 - hot)
	);
	float alpha = source.a * (1.0 - hot * 0.6);
	fragColor = vec4(color * alpha, alpha);
}
`;
var filmBurn = createEffect({
  type: "remotion/film-burn",
  label: "filmBurn()",
  documentationLink: "https://www.remotion.dev/docs/effects/film-burn",
  calculateKey: (params) => {
    const r = resolve(params);
    return `film-burn-${r.progress}-${r.center.join(":")}-${r.seed}`;
  },
  implementations: {
    webgpu: remotion__rspack_import_2.Internals.createEffectImplementation({
      setup: (target) => (0,_index_jax6y7mf_mjs__rspack_import_0/* .setupWebGpuSinglePass */.DS)(target, "film-burn"),
      apply: ({ source, width, height, params, state, gpuDevice }) => {
        if (!gpuDevice)
          throw new Error("A WebGPU device is required for the film-burn effect");
        const r = resolve(params);
        const uniformData = new Float32Array([
          width,
          height,
          r.progress,
          0,
          r.center[0],
          r.center[1],
          0,
          0
        ]);
        new Uint32Array(uniformData.buffer)[3] = r.seed;
        (0,_index_jax6y7mf_mjs__rspack_import_0/* .applyWebGpuSinglePass */.UI)({
          state,
          source,
          width,
          height,
          device: gpuDevice,
          shader: FILM_BURN_WEBGPU_SHADER,
          uniformData
        });
      },
      cleanup: _index_jax6y7mf_mjs__rspack_import_0/* .cleanupWebGpuSinglePass */.Gl
    }),
    webgl2: remotion__rspack_import_2.Internals.createEffectImplementation({
      setup: (target) => (0,_index_8p04sssx_mjs__rspack_import_1/* .setupSinglePass */.zE)(target, FRAGMENT_SHADER, "film burn", [
        "uResolution",
        "uProgress",
        "uCenter",
        "uSeed"
      ]),
      apply: ({ source, width, height, params, state, flipSourceY }) => {
        const r = resolve(params);
        const { gl, uniforms } = state;
        (0,_index_8p04sssx_mjs__rspack_import_1/* .prepareSinglePassSource */.yc)({
          state,
          source,
          width,
          height,
          flipSourceY
        });
        if (uniforms.uResolution)
          gl.uniform2f(uniforms.uResolution, width, height);
        if (uniforms.uProgress)
          gl.uniform1f(uniforms.uProgress, r.progress);
        if (uniforms.uCenter)
          gl.uniform2f(uniforms.uCenter, r.center[0], r.center[1]);
        if (uniforms.uSeed)
          gl.uniform1ui(uniforms.uSeed, r.seed);
        (0,_index_8p04sssx_mjs__rspack_import_1/* .drawSinglePass */.CT)(state);
      },
      cleanup: _index_8p04sssx_mjs__rspack_import_1/* .cleanupSinglePass */.ww
    })
  },
  schema: filmBurnSchema,
  validateParams: validateFilmBurnParams
});


__webpack_require__.d(__webpack_exports__, {
}, {
  filmBurn: filmBurn,
  filmBurnSchema: filmBurnSchema
});


},

}]);
//# sourceMappingURL=6856.bundle.js.map