import assert from 'node:assert/strict';
import {
  computeCaptionCornerResizeFontSize,
  computeTightCaptionFrameInsets,
  computeTightTextareaMetrics,
} from './captionPreviewBoxGeometry';

// Empty or invalid container returns null safely.
assert.equal(computeTightCaptionFrameInsets({ left: 0, right: 0, width: 0 }, []), null);
assert.equal(
  computeTightCaptionFrameInsets({ left: 100, right: 500, width: 400 }, [{ left: 120, right: 120, width: 0, height: 24 }]),
  null,
);

// Wrapped multi-line glyph rects produce tight horizontal frame insets inside the wider column container.
{
  const insets = computeTightCaptionFrameInsets(
    { left: 100, right: 700, width: 600 },
    [
      { left: 260, right: 540, width: 280, height: 32 },
      { left: 310, right: 490, width: 180, height: 32 },
    ],
    8,
  );
  assert.deepEqual(insets, { left: 152, right: 152 }, '选框左右应从 600px 列宽收紧到实际文字最宽包络+边距');
}

// Even when glyphs touch the edge of the container, padding stays bounded at -horizontalPad.
{
  const insets = computeTightCaptionFrameInsets(
    { left: 100, right: 300, width: 200 },
    [{ left: 100, right: 300, width: 200, height: 30 }],
    8,
  );
  assert.deepEqual(insets, { left: -8, right: -8 });
}

// Inline textarea metrics stay compact for short text and grow in rows when wrapped or explicit newlines exist.
{
  const short = computeTightTextareaMetrics({
    text: '短句字幕',
    font: '700 32px sans-serif',
    fontSize: 32,
    maxWidthPx: 640,
  });
  assert.ok(short.widthPx < 640, '短句字幕输入框不得铺满 640px 列宽');
  assert.equal(short.rows, 1);

  const multiline = computeTightTextareaMetrics({
    text: '第一行字幕\n第二行字幕',
    font: '700 32px sans-serif',
    fontSize: 32,
    maxWidthPx: 640,
  });
  assert.equal(multiline.rows, 2, '显式换行必须增加输入行数');

  const wrapped = computeTightTextareaMetrics({
    text: '这是一段很长很长会自动折行显示的测试字幕文本内容用来验证宽度封顶与行数计算',
    font: '700 32px sans-serif',
    fontSize: 32,
    maxWidthPx: 300,
  });
  assert.equal(wrapped.widthPx, 300, '超长字幕输入宽度封顶在 maxWidthPx');
  assert.ok(wrapped.rows >= 2, '超长字幕必须自动折行并扩大 rows');
}

// Corner resize adjusts fontSize proportionally for all four corners and clamps to 0.02..0.14.
{
  const center = { centerX: 500, centerY: 400 };
  const corners: Array<{ cornerX: -1 | 1; cornerY: -1 | 1; startX: number; startY: number; outX: number; outY: number; inX: number; inY: number }> = [
    { cornerX: -1, cornerY: -1, startX: 440, startY: 360, outX: 400, outY: 330, inX: 465, inY: 380 },
    { cornerX: 1, cornerY: -1, startX: 560, startY: 360, outX: 600, outY: 330, inX: 535, inY: 380 },
    { cornerX: -1, cornerY: 1, startX: 440, startY: 440, outX: 400, outY: 470, inX: 465, inY: 420 },
    { cornerX: 1, cornerY: 1, startX: 560, startY: 440, outX: 600, outY: 470, inX: 535, inY: 420 },
  ];
  for (const c of corners) {
    const grown = computeCaptionCornerResizeFontSize({
      baseFontSize: 0.04,
      ...center,
      startX: c.startX,
      startY: c.startY,
      clientX: c.outX,
      clientY: c.outY,
      cornerX: c.cornerX,
      cornerY: c.cornerY,
    });
    const shrunk = computeCaptionCornerResizeFontSize({
      baseFontSize: 0.06,
      ...center,
      startX: c.startX,
      startY: c.startY,
      clientX: c.inX,
      clientY: c.inY,
      cornerX: c.cornerX,
      cornerY: c.cornerY,
    });
    assert.ok(grown > 0.04, `corner (${c.cornerX},${c.cornerY}) outward drag increases fontSize`);
    assert.ok(shrunk < 0.06, `corner (${c.cornerX},${c.cornerY}) inward drag decreases fontSize`);
  }

  assert.equal(
    computeCaptionCornerResizeFontSize({
      baseFontSize: 0.12,
      centerX: 500,
      centerY: 400,
      startX: 560,
      startY: 440,
      clientX: 900,
      clientY: 700,
      cornerX: 1,
      cornerY: 1,
    }),
    0.14,
    'corner resize clamps maximum fontSize at 0.14',
  );
  assert.equal(
    computeCaptionCornerResizeFontSize({
      baseFontSize: 0.03,
      centerX: 500,
      centerY: 400,
      startX: 560,
      startY: 440,
      clientX: 450,
      clientY: 370,
      cornerX: 1,
      cornerY: 1,
    }),
    0.02,
    'corner resize clamps minimum fontSize at 0.02',
  );
  const zeroDist = computeCaptionCornerResizeFontSize({
    baseFontSize: 0.04,
    centerX: 500,
    centerY: 400,
    startX: 500,
    startY: 400,
    clientX: 520,
    clientY: 420,
    cornerX: 1,
    cornerY: 1,
  });
  assert.ok(zeroDist > 0.04, 'zero-distance start falls back to corner diagonal unit vector');
}

console.log('captionPreviewBoxGeometry.verify: ok (tight insets & compact inline textarea)');
