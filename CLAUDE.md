# X18 Print

A static web page that prints text, photos and QR codes on an X18 pocket thermal printer over Web Bluetooth. Main target is an iPhone using the Bluefy browser; it also runs in Chrome and Edge. See `README.md` for the user-facing description and the protocol table.

## Ground rules

- **One self-contained page.** `index.html` plus `printer.js`, and `qr.js` for the QR encoder. No build step, no framework, no dependencies to install, no external requests (fonts included).
- **`qr.js` is someone else's code:** Project Nayuki's QR Code generator 1.8.0, compiled from TypeScript and otherwise unchanged, with its MIT licence at the top. Don't edit it by hand; to update it, recompile the new release and keep the note and the export lines.
- **This repository is public.** Never add personal or device-specific details: no MAC addresses, no full device names (write `X18`, not the name with its suffix), no local paths, no real names or emails. That includes fixtures, screenshots and commit messages.
- **Keep `buildJob` byte-identical** to the Python reference. `npm test` enforces it; run it after any change to `printer.js`.
- **Say what was tested on what.** Real printer, simulated printer and "not run" are different claims; keep them apart in commits and in the README's support section.
- No firmware changes to the printer.

## Layout

| Path | What it is |
|---|---|
| `index.html` | Page, styles and app code (inline module script) |
| `printer.js` | Protocol: `crc8`, `cmd`, `buildJob`, `packRows`, and the `Printer` class |
| `qr.js` | QR encoder (vendored). Exports `QrCode` |
| `test/` | Node tests, no dependencies. `fixtures/card.*` are the test card, its packed rows and the reference job; `fixtures/qr.json` holds QR codes a reader has decoded |
| `reference/` | Python tools (need `bleak`, Pillow). `catprint.py` is the reference job builder; `fixtures.py` rebuilds the fixtures; `qrcheck.py` reads the QR fixture back with `zxing-cpp` |
| `docs/screenshot.png` | README screenshot |

## How the page works

- **Two kinds of settings, kept apart.** Picture settings (`PICTURE`: tab, text, font, size, QR, brightness, shading, sharpen…) are on the main page and saved under `x18-print`. Printer settings (`PRINTER`: darkness, lighten photos, pull-back, feed, send slowly) are in the Printer sheet, a `<dialog>` inside the form, and saved per printer under `x18-printer-settings`, keyed by the printer's name. `x18-printer` holds the last printer. `switchPrinter()` swaps profiles when a different printer connects or one is forgotten. All storage access is wrapped in try/catch.
- A new control goes on the main page only if it changes the picture; anything about the device goes in the sheet.
- **The print is centred on the paper by a per-printer setting, `centre`** (dots, positive = towards the picture's right). The paper does not sit centred under the head and can sit differently after a new roll, so this cannot be a constant. `placePrint()` derives `AREA` (the picture's width: 384 − 2·|centre|) and `SHIFT` (where each line starts); `fullWidth()` pads each line to the head's 384 dots.
- `render()` produces `current = { bits, height }`; the preview canvas and the print job both come from it, so the preview is exact. Text, QR codes and photos are three ways of filling it (`renderText`, `renderQr`, `renderImage`); nothing after that knows which one it was.
- **Photos go through two steps.** `tones()` turns grey levels into grey levels: brightness, contrast, the printer's lightening (a gamma curve, `lighten`), then sharpening. `shade()` turns those into dots by error diffusion (`DIFFUSE`: Floyd–Steinberg, Atkinson, Stucki), a repeating threshold tile (`SCREENS`: Bayer 8 × 8, halftone dots) or a plain threshold. A new method is one entry in `DIFFUSE` or `SCREENS` plus a line in `SHADES`, which builds the Shading sheet.
- **Lightening belongs to the printer, not the picture:** how much printed dots spread depends on the unit and its darkness setting, so `lighten` is saved per printer and changes photos only. The preview shows the lightened dots, because it always shows exactly what is sent.
- **The Shading sheet's samples** (`drawTiles`) are the middle of the picture drawn each way at one printer dot per screen point. The canvas is sized in whole points to match; scaling a dot pattern by a fraction produces moiré that isn't in the print.
- **QR mode** is a switch in the Text tab, not a tab of its own: the top row has no room for a third. `renderQr` draws the code in whole dots per square with a four-square blank margin, as large as the chosen share of the print width allows and never under 3 dots (0.375 mm) a square; text that would need smaller squares is refused with a message in the preview. That limit is about 1000 characters. The caption shrinks to fit one line before it wraps.
- `Printer.print(rows, { energy, feed, pullBack })` sends an optional pull-back, then the job from `buildJob`. `stop()` finishes the current line and then sends the normal closing commands.
- **Write size is measured at connect time** (`Printer._measure`). Some browsers silently drop a write longer than the link allows, with no error. A status query (`A3`) is 9 bytes and always answered, so one write holding n queries should bring n replies; the largest of 180 / 99 / 54 / 18 bytes that arrives whole becomes the chunk size. "Send slowly" caps it at 60 bytes every 30 ms.
- Every write hands over a buffer of exactly the bytes to send, never a slice of a larger one. Bluefy sent nothing usable when given slices; this was the cause of "sent without error, nothing printed".
- **Sending is paced at `Printer.rate` = 4000 bytes a second.** The printer prints about 40 lines (2.3 kB) a second and buffers the rest, so going faster gains nothing. At about 11 kB a second Bluefy on iOS intermittently lost the end of a long job, with no error.
- **The printer's replies say what arrived.** A job opens and closes with a status query. The first is answered at once; the last only when everything before it has been printed (501 lines: about 12 s after the start). `print()` waits for that reply, and if it never comes it sends the closing commands (feed, lattice end) once more so the paper still comes out. `unfinished` is set if even that brings no reply.
- A print that brings no status reply at all is reported as "Nothing reached the printer" instead of "Printed" (`Printer.unanswered`).
- Errors from Web Bluetooth are not always `Error` objects (Bluefy rejects with bare values). Use `errorText(e)`, never `e.message` directly.
- Reconnecting: within one page load `reconnect()` needs no device list. After a reload it only works where the browser offers `navigator.bluetooth.getDevices()` and keeps permissions; `quietConnect()` tries once on page open and when the tab becomes visible again. The connection is held for as long as the page is open.

## Design

The look was set with an audit against the unslop skill's checklist. Keep to it when adding controls.

- **One moment:** the paper strip in its dark well. Everything else stays quiet.
- **Colour:** every colour is a named variable at the top of the stylesheet; don't add one-off hex values. Pink (`--stripe`) means "selected" or "in progress" only: the active tab, the progress bar, the connecting dot. Sliders, switches and focus rings use ink.
- **Type:** the rounded system stack, sizes 24 / 18 / 16 / 14 / 12, weights 400 and 500, with 600 only for the title, Print and the Bold toggle. Sentence case, no trailing period on single-sentence labels and hints.
- **Spacing:** multiples of 4px. Groups are separated by a hairline and 20px; items inside a group by 8 to 16.
- **Controls:** secondary buttons are a raised surface with a hairline. A choice is a segmented track with the chosen item raised; a lone segment is an on/off toggle; a setting that is on or off is a switch. A choice with more options than fit one row is a button showing the current one, opening a sheet of sample tiles in the same recessed track (Shading). Tapping a tile picks it and closes the sheet.
- **Motion:** one curve (`--ease`) at 150 ms on colour, background and transform. Nothing loops except the connecting dot.
- **Phone layout (under 900px): one screen, nothing scrolls.** The page is a column exactly as tall as the visible screen (`--vvh`, kept in step with `visualViewport`, so it shrinks when the keyboard opens). The preview takes whatever height is left and the paper is drawn as large as fits (`--ratio` plus container units); only a very long strip scrolls, inside the printer. Controls are packed into at most three compact rows per tab; elements marked `data-when="plain"` or `data-when="qr"` swap places when QR is switched. While the text box has focus, everything but the preview, the text box and Print is hidden. The user asked for this after finding the scrolling version "a nightmare" on an iPhone; don't add anything to the phone layout that brings page scrolling back.
- **The printer's strip** above the paper shows the connection state on the left and the print's size on the right. There is no separate header or caption on phones.
- **Messages** float above Print as a tappable note and never move the layout. Plain ones clear after 4 s; problems stay.
- **Wide screens:** controls on the left, the printer in a sticky second column, Print in a fixed bar.
- Changes to the picture are drawn on the next animation frame. Print draws any pending change first, so it never sends a stale picture.

## Calibration (measured on a real X18)

- Border target is 4.5 mm on all four sides.
- Defaults: `before` 28 dots (pull back 3.5 mm), `after` 92 dots (feed 11.5 mm), `centre` 4 dots (print 47 mm wide, starting 8 dots into each line).
- Sideways position is not stable: the same settings gave 4.5 / 4.5 mm side gaps on 2026-12-04 and 3.5 / 5.5 mm later the same day, with no code change. Treat it as something the user re-adjusts, not a constant to re-measure.
- Roughly 8 mm of paper sits between the print head and the tear bar.
- Darkness 12000 prints well; the slider runs 6000 to 18000 although the protocol allows up to 65535.
- `lighten` defaults to 0 (off) because nobody has measured how much this printer darkens a photo. Give it a default only after comparing prints.

Don't change these defaults without a new measurement from a real printer.

## What is verified

- **On a real X18, from Chrome on Windows:** connect, print, feed, pull back, the border defaults.
- **Simulated only:** Stop, slow sending, reconnect after reload, forget, per-printer settings, resending a lost end of job.
- **On screen only, never printed (2026-12-05):** QR codes, the Fine, Newsprint and Weave shading methods, Sharpen and Lighten photos. The QR print bitmaps (the 384-dot lines as sent) were read back correctly by zxing-cpp at 11, 4 and 3 dots a square, with and without a caption, and with the print moved sideways. Whether a 3-dot code survives real printing is not known. The three older shading methods give the same dots as before the rewrite, compared bit for bit.
- **On a real X18, from Bluefy 3.9.3 on iOS 18 (2026-12-04):** connecting through "Show all nearby devices", status replies, the measured write size (180 bytes arrives whole), and printing text and pictures. `getDevices()` is offered. One 501-line picture in three lost its ending at the old sending speed; the pacing and the end-of-job check that followed are not yet confirmed there.
- **Unverified:** the device filter in Bluefy and whether it reconnects after a reload; the meaning of the status bits (0x01 no paper, 0x02 cover open, 0x04 overheat, 0x08 low battery come from other cat-printer code); flow-control pause packets (`AE`), which are handled but have never been seen.

## Testing

- `npm test` for the protocol and the QR encoder.
- After changing anything QR-related, read the result back with a real decoder, not by eye: `reference/qrcheck.py` for the encoder, and a decoder run on a capture of the page for sizes and margins.
- `python3 -m http.server` and open `http://localhost:…` to check the page. Web Bluetooth needs HTTPS or localhost.
- The page can be exercised without a printer by replacing `navigator.bluetooth` with a fake device before tapping Connect; `test/reconnect.test.mjs` shows the shape of one.
- To redo the README screenshot, stage the page that way and capture it with headless Chrome.
- If prints come out with gaps or garbage, slow the writes down before suspecting the protocol.
