"use strict";
(self["rspackChunksparrowx_reels"] = self["rspackChunksparrowx_reels"] || []).push([[1261], {
1788(__unused_rspack___webpack_module__, __webpack_exports__, __webpack_require__) {
__webpack_require__.r(__webpack_exports__);
/* import */ var _index_8p04sssx_mjs__rspack_import_0 = __webpack_require__(6359);
/* import */ var _index_jax6y7mf_mjs__rspack_import_1 = __webpack_require__(2640);
/* import */ var _index_wxhvgv2s_mjs__rspack_import_4 = __webpack_require__(8197);
/* import */ var _index_4fvp93ps_mjs__rspack_import_3 = __webpack_require__(4075);
/* import */ var remotion__rspack_import_2 = __webpack_require__(3947);





// src/radial-wipe.ts

var DEFAULT_PROGRESS = 0;
var DEFAULT_START_ANGLE = 0;
var DEFAULT_CENTER = [0.5, 0.5];
var DEFAULT_DIRECTION = "clockwise";
var DEFAULT_FEATHER = 0;
var DIRECTIONS = ["clockwise", "counterclockwise", "both"];
var radialWipeSchema = {
  progress: {
    type: "number",
    min: 0,
    max: 1,
    step: 0.01,
    default: DEFAULT_PROGRESS,
    description: "Progress",
    hiddenFromList: false
  },
  startAngle: {
    type: "rotation-degrees",
    step: 1,
    default: DEFAULT_START_ANGLE,
    description: "Start angle"
  },
  center: {
    type: "uv-coordinate",
    min: 0,
    max: 1,
    step: 0.01,
    default: DEFAULT_CENTER,
    description: "Center"
  },
  direction: {
    type: "enum",
    variants: { clockwise: {}, counterclockwise: {}, both: {} },
    default: DEFAULT_DIRECTION,
    description: "Direction"
  },
  feather: {
    type: "number",
    min: 0,
    max: 360,
    step: 1,
    default: DEFAULT_FEATHER,
    description: "Feather",
    hiddenFromList: false
  }
};
var resolve = (p) => ({
  progress: p.progress ?? DEFAULT_PROGRESS,
  startAngle: p.startAngle ?? DEFAULT_START_ANGLE,
  center: p.center ?? DEFAULT_CENTER,
  direction: p.direction ?? DEFAULT_DIRECTION,
  feather: p.feather ?? DEFAULT_FEATHER
});
var FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uCenter;
uniform float uStartAngle;
uniform float uProgress;
uniform float uFeather;
uniform int uDirection;

void main() {
	vec4 source = texture(uSource, vUv);
	if (uProgress <= 0.0) { fragColor = source; return; }
	if (uProgress >= 1.0) { fragColor = vec4(0.0); return; }
	vec2 delta = (vec2(vUv.x, 1.0 - vUv.y) - uCenter) * uResolution;
	// atan(0, 0) is undefined; the center belongs to the erased sector.
	if (dot(delta, delta) == 0.0) { fragColor = vec4(0.0); return; }
	float angle = mod(degrees(atan(delta.x, -delta.y)) - uStartAngle, 360.0);
	float sweep = 360.0;
	if (uDirection == 1) angle = 360.0 - angle;
	if (uDirection == 2) { angle = min(angle, 360.0 - angle); sweep = 180.0; }
	float distance = angle - uProgress * sweep;
	float mask = uFeather > 0.0 ? clamp(distance / uFeather + 0.5, 0.0, 1.0) : step(0.0, distance);
	fragColor = source * mask;
}
`;
var WEBGPU_SHADER = `
${_index_jax6y7mf_mjs__rspack_import_1/* .WEBGPU_SINGLE_PASS_VERTEX */.fH}
struct Params { resolutionCenter: vec4f, controls: vec4f, }
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var sourceSampler: sampler;
@group(0) @binding(2) var<uniform> params: Params;
@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {
	let color = textureSampleLevel(source, sourceSampler, input.uv, 0);
	let progress = params.controls.y;
	if (progress <= 0.0) { return color; }
	if (progress >= 1.0) { return vec4f(0); }
	let delta = (input.uv - params.resolutionCenter.zw) * params.resolutionCenter.xy;
	if (dot(delta, delta) == 0.0) { return vec4f(0); }
	// Avoid the implementation-dependent atan2 result at a signed-zero X argument.
	var polarAngle = atan2(delta.x, -delta.y);
	if (delta.y == 0.0) { polarAngle = select(-1.5707963267948966, 1.5707963267948966, delta.x >= 0.0); }
	let rawAngle = degrees(polarAngle) - params.controls.x;
	var angle = rawAngle - 360.0 * floor(rawAngle / 360.0);
	var sweep = 360.0;
	if (params.controls.w == 1.0) { angle = 360.0 - angle; }
	if (params.controls.w == 2.0) { angle = min(angle, 360.0 - angle); sweep = 180.0; }
	let distance = angle - progress * sweep;
	var mask = step(0.0, distance);
	if (params.controls.z > 0.0) { mask = clamp(distance / params.controls.z + 0.5, 0.0, 1.0); }
	return color * mask;
}
`;
var radialWipe = remotion__rspack_import_2.Internals.createEffect({
  type: "remotion/radial-wipe",
  label: "radialWipe()",
  documentationLink: "https://www.remotion.dev/docs/effects/radial-wipe",
  calculateKey: (params) => `radial-wipe-${JSON.stringify(resolve(params))}`,
  implementations: {
    webgpu: remotion__rspack_import_2.Internals.createEffectImplementation({
      setup: (target) => (0,_index_jax6y7mf_mjs__rspack_import_1/* .setupWebGpuSinglePass */.DS)(target, "radial-wipe"),
      apply: ({ source, width, height, params, state, gpuDevice }) => {
        if (!gpuDevice) {
          throw new Error("A WebGPU device is required for the radial-wipe effect");
        }
        const r = resolve(params);
        (0,_index_jax6y7mf_mjs__rspack_import_1/* .applyWebGpuSinglePass */.UI)({
          source,
          width,
          height,
          state,
          device: gpuDevice,
          shader: WEBGPU_SHADER,
          uniformData: new Float32Array([
            width,
            height,
            r.center[0],
            r.center[1],
            r.startAngle % 360,
            r.progress,
            r.feather,
            DIRECTIONS.indexOf(r.direction)
          ])
        });
      },
      cleanup: _index_jax6y7mf_mjs__rspack_import_1/* .cleanupWebGpuSinglePass */.Gl
    }),
    webgl2: remotion__rspack_import_2.Internals.createEffectImplementation({
      setup: (target) => (0,_index_8p04sssx_mjs__rspack_import_0/* .setupSinglePass */.zE)(target, FRAGMENT_SHADER, "radial wipe", [
        "uResolution",
        "uCenter",
        "uStartAngle",
        "uProgress",
        "uFeather",
        "uDirection"
      ]),
      apply: ({ source, width, height, params, state, flipSourceY }) => {
        const r = resolve(params);
        const { gl, uniforms } = state;
        (0,_index_8p04sssx_mjs__rspack_import_0/* .prepareSinglePassSource */.yc)({
          state,
          source,
          width,
          height,
          flipSourceY
        });
        gl.uniform2f(uniforms.uResolution, width, height);
        gl.uniform2f(uniforms.uCenter, r.center[0], r.center[1]);
        gl.uniform1f(uniforms.uStartAngle, r.startAngle % 360);
        gl.uniform1f(uniforms.uProgress, r.progress);
        gl.uniform1f(uniforms.uFeather, r.feather);
        gl.uniform1i(uniforms.uDirection, DIRECTIONS.indexOf(r.direction));
        (0,_index_8p04sssx_mjs__rspack_import_0/* .drawSinglePass */.CT)(state);
      },
      cleanup: _index_8p04sssx_mjs__rspack_import_0/* .cleanupSinglePass */.ww
    })
  },
  schema: radialWipeSchema,
  validateParams: (params) => {
    (0,_index_4fvp93ps_mjs__rspack_import_3/* .assertEffectParamsObject */.db)(params, "Radial wipe");
    (0,_index_wxhvgv2s_mjs__rspack_import_4/* .assertOptionalFiniteNumber */.FC)(params.progress, "progress");
    (0,_index_wxhvgv2s_mjs__rspack_import_4/* .assertOptionalFiniteNumber */.FC)(params.startAngle, "startAngle");
    (0,_index_wxhvgv2s_mjs__rspack_import_4/* .assertOptionalFiniteNumber */.FC)(params.feather, "feather");
    if (params.center !== undefined) {
      if (!Array.isArray(params.center) || params.center.length !== 2) {
        throw new TypeError('"center" must be a tuple of two finite numbers');
      }
      (0,_index_4fvp93ps_mjs__rspack_import_3/* .assertRequiredFiniteNumber */.c1)(params.center[0], "center[0]");
      (0,_index_4fvp93ps_mjs__rspack_import_3/* .assertRequiredFiniteNumber */.c1)(params.center[1], "center[1]");
    }
    const r = resolve(params);
    if (params.direction !== undefined && !DIRECTIONS.includes(params.direction)) {
      throw new TypeError('"direction" must be "clockwise", "counterclockwise" or "both"');
    }
    (0,_index_wxhvgv2s_mjs__rspack_import_4/* .validateUnitInterval */.yk)(r.progress, "progress");
    (0,_index_wxhvgv2s_mjs__rspack_import_4/* .validateUnitInterval */.yk)(r.center[0], "center[0]");
    (0,_index_wxhvgv2s_mjs__rspack_import_4/* .validateUnitInterval */.yk)(r.center[1], "center[1]");
    (0,_index_wxhvgv2s_mjs__rspack_import_4/* .validateNonNegative */.XP)(r.feather, "feather");
    if (r.feather > 360)
      throw new TypeError('"feather" must be at most 360');
  }
});


__webpack_require__.d(__webpack_exports__, {
}, {
  radialWipe: radialWipe
});


},

}]);
//# sourceMappingURL=1261.bundle.js.map