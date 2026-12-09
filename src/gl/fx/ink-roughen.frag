#version 300 es
precision highp float;
uniform sampler2D u_input;
uniform float u_amount;
uniform float u_scale;
uniform float u_dryInk;
uniform float u_seed;
uniform vec2 u_resolution;
in vec2 v_texCoord;
out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32 + u_seed);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  vec2 res = max(u_resolution, vec2(1.0));
  vec2 nUv = v_texCoord * max(u_scale, 2.0);
  float nx = valueNoise(nUv) - 0.5;
  float ny = valueNoise(nUv + vec2(17.3, 9.1)) - 0.5;
  vec2 disp = vec2(nx, ny) * (u_amount * 6.0) / res;
  vec2 sampleUv = clamp(v_texCoord + disp, vec2(0.0), vec2(1.0));
  vec4 c = texture(u_input, sampleUv);
  if (c.a <= 0.001) {
    fragColor = vec4(0.0);
    return;
  }
  float fiber = valueNoise(v_texCoord * (u_scale * 3.5) + vec2(u_seed, u_seed * 0.7));
  float inkBreak = smoothstep(0.0, 0.45, fiber + (1.0 - clamp(u_dryInk, 0.0, 1.0)));
  vec3 src = c.rgb / c.a;
  float alpha = c.a * mix(1.0, inkBreak, clamp(u_dryInk, 0.0, 0.85) * 0.45);
  fragColor = vec4(src * alpha, alpha);
}
