#version 300 es
precision highp float;
uniform sampler2D u_input;
uniform float u_amount;
uniform float u_size;
uniform float u_flicker;
uniform float u_warmth;
uniform float u_time;
in vec2 v_texCoord;
out vec4 fragColor;
float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
void main() {
  vec4 c = texture(u_input, v_texCoord);
  float s = max(u_size, 0.5);
  float frameStep = floor(u_time * 24.0);
  vec2 g = floor(v_texCoord * vec2(320.0, 180.0) / s);
  float n = hash(g + frameStep);
  float flickerHash = hash(vec2(frameStep * 0.37, 13.7)) - 0.5;
  float gateGain = 1.0 + flickerHash * clamp(u_flicker, 0.0, 0.5) * 0.35;
  float grain = (n - 0.5) * 2.0 * u_amount;
  vec3 tint = vec3(1.0 + u_warmth * 0.35, 1.0 + u_warmth * 0.1, 1.0 - u_warmth * 0.25);
  vec3 rgb = c.rgb * gateGain + grain * tint * c.a;
  fragColor = vec4(clamp(rgb, 0.0, c.a), c.a);
}
