#version 300 es
precision highp float;
uniform sampler2D u_input;
uniform float u_amount;
uniform float u_softness;
uniform float u_roundness;
uniform vec3 u_tintColor;
in vec2 v_texCoord;
out vec4 fragColor;
void main() {
  vec4 c = texture(u_input, v_texCoord);
  if (c.a <= 0.001) {
    fragColor = c;
    return;
  }
  vec3 src = c.rgb / c.a;
  vec2 uv = v_texCoord * 2.0 - 1.0;
  uv.x *= mix(1.0, u_roundness, 0.5);
  float d = length(uv);
  float edge = 1.15 - u_amount * 0.72;
  float mask = smoothstep(edge - max(u_softness, 0.05), edge + max(u_softness, 0.05) * 0.55, d);
  vec3 tinted = mix(src, src * (0.25 + 0.45 * u_tintColor), mask * clamp(u_amount, 0.0, 1.0));
  fragColor = vec4(clamp(tinted, 0.0, 1.0) * c.a, c.a);
}
