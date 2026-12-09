#version 300 es
precision highp float;
uniform sampler2D u_input;
uniform float u_dotSize;
uniform float u_angle;
uniform float u_intensity;
uniform float u_contrast;
uniform vec3 u_inkColor;
uniform vec2 u_resolution;
in vec2 v_texCoord;
out vec4 fragColor;
void main() {
  vec4 c = texture(u_input, v_texCoord);
  if (c.a <= 0.001) {
    fragColor = c;
    return;
  }
  vec3 src = c.rgb / c.a;
  float luma = dot(src, vec3(0.299, 0.587, 0.114));
  luma = clamp((luma - 0.5) * u_contrast + 0.5, 0.0, 1.0);
  float rad = radians(u_angle);
  float cs = cos(rad);
  float sn = sin(rad);
  vec2 px = v_texCoord * u_resolution;
  vec2 rotPx = vec2(px.x * cs - px.y * sn, px.x * sn + px.y * cs);
  float cell = max(u_dotSize, 2.0);
  vec2 cellUv = mod(rotPx, cell) - cell * 0.5;
  float dist = length(cellUv);
  float radius = (1.0 - luma) * cell * 0.48;
  float dotMask = 1.0 - smoothstep(radius - 0.75, radius + 0.75, dist);
  vec3 printed = mix(src, src * mix(vec3(1.0), u_inkColor, 0.85), dotMask);
  vec3 finalRgb = mix(src, printed, clamp(u_intensity, 0.0, 1.0));
  fragColor = vec4(clamp(finalRgb, 0.0, 1.0) * c.a, c.a);
}
