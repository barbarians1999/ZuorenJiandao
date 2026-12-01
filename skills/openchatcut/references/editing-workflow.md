# Edit an OpenChatCut project

## Start with current state

1. Call `openchatcut_status`.
2. Call `list_projects` when the project is not already identified.
3. Call `target_project` with the selected project ID.
4. When specialized guidance applies, call `load_skill`; it requires no edit
   session or `editSessionId`.
5. Call `begin_edit_session` and keep the returned `editSessionId`.
6. Call `read_project` with that session ID before the first mutation.

Use `approvalMode: "manual"` by default. Use `"auto"` only when the user asks
for an unattended, atomic application.

## Load specialized guidance

Call `load_skill` after targeting the project and before specialized work. Common skill names include:

- `talking-head-guide`
- `transcription`
- `create-motion-graphics`
- `image-gen`
- `video-gen`
- `voice`
- `music`
- `shader-gen`
- `export`
- `verification`

Treat the live `load_skill` tool description as the current catalog. If a
loaded skill lists support files, request the relevant one with its `file`
argument.

## Apply edits

- Use IDs returned by `read_project`, discovery tools, or prior receipts.
- Keep every editor call in the same edit session.
- Re-read the project after a failed mutation or when the timeline may be
  stale.
- Use `view_timeline_frames`, `inspect_color`, or the verification skill after
  visual edits (supports `format: "png"`, `fullResolution: true`, `outputDir`, up to 16 frames).
- Use the stateless control tool `export_preview_frames` (or `npm run render:frames`)
  to render PNG/JPG preview frames directly to disk when the desktop window is closed.

### Universal Visual & Camera Capabilities (`edit_item`)

- **Masks (`mask` + `maskX/Y/Width/Height/Feather` keyframes)**: `rectangle`, `ellipse`,
  `circle`, `polygon` (`points`, `cornerRadius`), or B&W/alpha `image` (`maskSrc`/`maskAssetId`/`maskChannel`), with `feather` and `invert`.
- **3D Layer Styling & Blend Modes**: `props.layerShadow*` (`Enabled`, `Color`, `Opacity`,
  `Blur`, `OffsetX`, `OffsetY`), `props.layerOutline*` (`Enabled`, `Style: "solid" | "torn-paper"`,
  `Color`, `Width`, `Opacity`), and `transform.blendMode` (`normal`, `multiply`, `screen`, `overlay`, etc.).
- **Keyframe Easings & Text Entrances**: `expoOut`, `cubicIn`, `quartInOut`, `cubicOut`, `springOut`,
  or `[x1, y1, x2, y2]` tuples; text `entrance: "baseline-up" | "stagger-up" | "word-stagger" | "highlighter"`
  and `textStylePreset: "highlighter-mark"` (`highlightAnimated`, `highlightStartSec`, `highlightDurationSec`).
- **Virtual Camera & 2.5D Parallax**: add `type: "camera"` (`cameraPreset`: `gallery-pan` |
  `slow-push` | `slow-pull` | `pan-left` | `pan-right` | `static`, `cameraScope`: `all-below` | `bound`)
  and set `transform.parentId` + `transform.parallax` (`0` = locked HUD, `0.8` = distant background,
  `1.0` = mid, `1.2` = foreground) on child layers.
- Keep generation and other immediate side effects outside a proposal unless
  the exposed tool explicitly supports the draft session.

## Review and finish

1. Call `review_edit_session` after all draft edits are ready.
2. For manual mode, tell the user the proposal is ready inside OpenChatCut.
3. Poll `get_edit_session` when the client needs the final state.
4. Report completion only when the status is `applied`.
5. If the status is `rejected` or `discarded`, report that exact result.

Applied operations form one atomic undo step.
