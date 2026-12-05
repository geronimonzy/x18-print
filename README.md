# X18 Print

A single web page that prints text, photos and QR codes on an **X18 pocket thermal printer** over Bluetooth. No app to install and nothing to sign up for: open the page, connect, print.

It was written as a replacement for the printer's own phone app, and talks to the printer directly from the browser with [Web Bluetooth](https://developer.mozilla.org/docs/Web/API/Web_Bluetooth_API).

![X18 Print on a phone: the image tab with the test card in the paper preview, the sheet for choosing how greys are drawn, and a link printed as a QR code](docs/screenshot.png)

## What it does

- **Text:** type a note, list or label. Choose sans, serif or mono, bold, alignment and size (shown in millimetres). Long lines wrap to the paper.
- **Photos:** pick or take a picture, adjust brightness and contrast, and choose how greys are drawn. Tap **Shading** to see a piece of your own picture drawn six ways, dot for dot, and pick one. Turn a picture sideways to print it as a long banner.
- **QR codes:** switch on **QR** in the Text tab and whatever is in the text box (a link, a Wi-Fi string, a note) prints as a QR code, as large as fits or smaller, with the text underneath if you want it.
- **Exact preview:** the paper strip on screen shows the same dots the printer will burn.
- **One screen on a phone:** the preview, the controls and Print all fit without scrolling, including while the keyboard is open.
- **Even borders:** the page pulls the paper back before each print and feeds a matching amount after, so the blank border is the same on all four sides.
- **A space for the printer:** the main page only edits the picture. Darkness, lightening for photos, the border, paper nudging and connection options live behind the **Printer** button and are saved separately for each printer.
- **Stop:** ends a print cleanly, part-way through.
- **Remembers things:** your picture settings and the printer you picked. It reconnects on its own when the browser allows it.

## Use it

You need a browser with Web Bluetooth and a page served over HTTPS (or `localhost`).

| Device | Browser |
|---|---|
| Windows, macOS, Linux, ChromeOS | Chrome or Edge |
| Android | Chrome |
| iPhone, iPad | [Bluefy](https://apps.apple.com/app/id1492822055) (Safari has no Web Bluetooth) |

1. Switch the printer on. Close any other app that is connected to it: it accepts one connection at a time.
2. Open the page and tap **Connect**. Pick the device whose name starts with `X18`.
3. Type something or choose a photo, then tap **Print**.

**Open it here: <https://geronimonzy.github.io/x18-print/>**

To host it yourself, serve this folder from any static HTTPS host such as GitHub Pages. There is no build step.

## Printer support

Built for and tested on one **X18** (JieLi chip, firmware 3.0.5, 384 dots across 48 mm, 56–57 mm paper). The X18 speaks the same `51 78` protocol as many other "cat printers" (GB01, GB02, GT01, MX05 and similar), so those may work too, but none have been tried.

**What has actually been tested:** connecting, printing text and photos, paper pull-back and feed, and the border calibration, from Chrome on Windows with a real X18. Connecting and printing text and photos also work from Bluefy on an iPhone. The Stop button and the automatic reconnect have only been run against a simulated printer.

QR codes and the three newer shading methods (Fine, Newsprint, Weave) have not been printed on a real X18 yet. The QR codes were checked by reading the exact dots the page would send with a separate QR reader, at every size down to the smallest.

## Shading

A thermal printer can only burn a dot or leave it, so greys have to be made of dots.

| Choice | Method | Good for |
|---|---|---|
| Smooth | Floyd–Steinberg error diffusion | Most photos |
| Crisp | Atkinson error diffusion | High contrast, drawings, a lighter look |
| Fine | Stucki error diffusion | Photos with soft gradients such as skies and skin |
| Newsprint | Halftone dots on a 45° grid | A newspaper look; the most forgiving if the printer prints dark |
| Weave | Ordered dithering, 8 × 8 Bayer pattern | A regular, even texture; graphics and screenshots |
| Solid | Plain threshold | Line art, logos, text in a picture |

**Sharpen**, in the same sheet, brings out edges before the picture is turned into dots.

Printed dots spread a little into their neighbours, so a photo usually prints darker than its preview. **Lighten photos**, under **Printer**, lifts the middle greys to make up for it. It starts switched off and is saved for each printer.

## Getting an even border

The printer always leaves some blank paper around a print:

- **Sides:** the head prints 48 mm on wider paper, so each side stays blank.
- **Top:** the paper between the print head and the tear bar is already past the head when a print starts.
- **Bottom:** whatever is fed after the last line, minus that same distance.

The defaults (pull back 3.5 mm, feed 11.5 mm, print 47 mm wide) gave 4.5 mm on every side on the unit this was tuned on. If yours differs, tap **Printer** and move the two sliders under Darkness: more pull-back shrinks the top gap, more feed grows the bottom gap. The values are saved for that printer.

The paper doesn't sit exactly centred under the print head, and it can sit a little differently after a new roll. If one side gap is wider, use **Move the print sideways** in the same sheet: move the print towards the wider gap by half the difference. Tear the paper at the tear bar before printing so the edge starts in a known place.

## If something goes wrong

Tap **Printer** at the top of the page.

- **Printer not in the list:** use *Show all nearby devices*.
- **"This device's Bluetooth is off or missing":** the browser can't see a Bluetooth radio. On Windows, a USB adapter that has been handed to a virtual machine or to the Linux subsystem with `usbipd` is invisible to Windows until it is detached.
- **Gaps or garbage in the print:** switch on *Send slowly*.
- **Wrong device remembered:** *Forget this printer*.
- **The pairing box appears after every reload:** that box belongs to the browser. Chrome only skips it once permissions are stored across reloads, which currently sits behind browser flags. While the tab stays open, reconnecting never shows it.
- The **Connection log** at the bottom of that sheet shows everything the printer sends back, which helps when reporting a problem.

## How it works

Everything is in three files:

- [`index.html`](index.html): the page. Draws the text, photo or QR code, turns it into 1-bit dots, shows the preview and drives the printer.
- [`printer.js`](printer.js): the protocol. Builds print jobs and wraps the Web Bluetooth connection.
- [`qr.js`](qr.js): the QR code encoder, a copy of Project Nayuki's library.

The printer exposes GATT service `AE30`. Commands and image data are written to characteristic `AE01`; replies arrive as notifications on `AE02`. Each packet is:

```
51 78  CMD  00  LEN_lo LEN_hi  DATA…  CRC8(DATA, poly 0x07)  FF
```

| Command | Meaning |
|---|---|
| `A3` | Ask for status |
| `A4` | Quality (50) |
| `AF`, `BE` | Set darkness (heat energy), then apply it |
| `BD` | Paper speed; lower is faster |
| `A6` | Start / end of a picture |
| `A2` | One line of 384 dots: 48 bytes, lowest bit is the leftmost dot, 1 is black |
| `A1`, `A0` | Feed paper / pull it back, in dots (8 dots per mm) |
| `A8` | Device info (firmware version) |

A print is: status, quality, darkness, speed, start, one `A2` per line, feed, end, status.

## Develop

No dependencies and no build. You need Node only for the tests.

```sh
npm test                      # protocol tests
python3 -m http.server 8000   # then open http://localhost:8000
```

`npm test` checks that `printer.js` builds byte-for-byte the same job as the Python reference, runs the stop and reconnect logic against a simulated printer and browser, and checks the QR encoder against codes that a separate reader has decoded.

### Python reference tools

`reference/` holds small command-line tools for Linux with [`bleak`](https://github.com/hbldh/bleak) and Pillow. They were used to work out the protocol and are handy for testing without a browser.

| Script | What it does |
|---|---|
| `catprint.py ADDRESS image.png [energy]` | Prints an image |
| `gatt.py ADDRESS` | Lists the printer's GATT services and characteristics |
| `probe.py ADDRESS` | Sends status queries and prints the replies |
| `render.py out` | Draws the test card |
| `fixtures.py` | Rebuilds the test fixtures from the test card |
| `qrcheck.py` | Reads back every QR code in the test fixture with a separate reader (needs `zxing-cpp`) |

## Credits

The protocol was pieced together with help from two open cat-printer projects: [rbaron/catprinter](https://github.com/rbaron/catprinter) and [NaitLee/Cat-Printer](https://github.com/NaitLee/Cat-Printer).

QR codes are made by Project Nayuki's [QR Code generator library](https://www.nayuki.io/page/qr-code-generator-library) (MIT), included as `qr.js` with its licence.

## License

[MIT](LICENSE). `qr.js` is also MIT, copyright Project Nayuki; its licence text is at the top of that file.
