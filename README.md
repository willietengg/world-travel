# World Travel 🌍

**English** · [中文](README.zh-CN.md)

Made by [@willietengg](https://github.com/willietengg)

**Live:** <https://willietengg.github.io/world-travel/> (works on computer and phone; photos stay in each person's own browser)

A realistic 3D globe floating in a starry sky. Save your travel photos by country or city, then spin the globe and fly into places with your mouse, your finger, or hand gestures in front of the camera.

## Features

- Realistic globe with day/night lights, clouds, oceans and terrain, in a hand-drawn Milky Way sky
- Random space events: planets, nebulae, black holes, comets, UFOs, meteor showers and more, in four rarity levels
- Fly into a country to see it from above, with sharp satellite imagery and city names
- Save photos by country or by city; city photos sit next to their city on the map
- Hand gestures through your camera (no installing anything)
- Two styles: **Realistic** and **Fun** (bright colours, cute faces, sticker photos)
- A meteor trail follows your mouse, finger or hand
- Chinese and English interface
- Search any country or city

## Run it on your computer

The camera only works on `https` or `localhost`, so start a small local server (Python comes with macOS):

```bash
cd world-travel && python3 -m http.server 5180 --bind 127.0.0.1
```

Then open <http://localhost:5180> in Chrome, press **✋ Gestures** at the top right, and allow the camera.

## Hand gestures

| Gesture | On the globe | In a country |
|---|---|---|
| ✋ Open hand, move it | Turn the globe | Move the map |
| ☝️ Point one finger and hold (about 0.8 s, until the ring fills) | Fly into that country | Enlarge that photo, or open a city's upload card |
| ✊ Fist | The globe spins wildly (let go and it slows down) | Arrange photos in rows |
| ✌️ Index + middle finger, swipe down | — | Back to the globe (closes an open photo first) |
| 👋 Wave your whole hand left or right | — | Also back to the globe |

Gestures are smoothed: the globe and cursor stay still when your hand is still, and a lost frame or a wrong guess for a frame or two won't break anything. A wave has to cross about 30% of the frame in one direction; shaking back and forth doesn't count.

Mouse works too: drag to turn, click a country or photo, `Esc` to go back, `G` to switch between scattered and rows.

The search bar at the top takes country or city names in Chinese or English (e.g. Japan, Chengdu, 东京). Pick one and the globe flies there; picking a city zooms right in and opens its upload card. Press `/` to start typing.

Inside a country you can look around freely: scroll, pinch, or the ＋ − buttons to zoom, drag to move. The closer you zoom, the more city names and dots appear, and the sharper the satellite image gets.

## Saving photos

- **＋ Add photos** at the top right → pick a country (click it, point at it, or search) → optionally pick a city → choose photos
- Or fly into a country, click a city, then **＋ Add photos here**
- Or open a country and press **＋ Add**, or drag photos onto the page
- Photos are shrunk to 1600 px and saved in **this browser's IndexedDB** on this device. Nothing is uploaded, so another browser or device won't see them.
- iPhone HEIC photos don't open in Chrome; convert them to JPG first (or use Safari)

## Options in the address bar

- `?lang=en` or `?lang=zh`: interface language
- `?style=toon`: open in the Fun style

## Files

- `index.html`: page layout
- `style.css`: styles
- `app.js`: globe, sky, albums and gestures
- `space.js`: random space events
- `cities.js`: city names and dots inside a country
- `trail.js`: the meteor trail
- `i18n.js`: Chinese and English text
- `footprint.js`: countries you've been to, sorting by place, the sorting page and share cards
- `data/extra-countries.json`: small countries and territories too small for the world map (Singapore, Maldives, Macau…)
- `data/places.json`: country names in both languages and 7,342 cities (from Natural Earth)

All libraries load from CDNs, so there is nothing to install or build.

## Mac app: Footprint

The `mac/` folder is a native Mac app built from the same page. It's called **Footprint**: a travel album that keeps your original photos and videos inside the app.

- **Add photos & videos** (or drag photos, videos or whole folders onto the window). The app reads where and when each one was taken and sorts it by country and city on its own (e.g. Tokyo, Osaka), with no internet needed. Anything without a location goes to **Others**.
- **Sort**: filter by month and place, tick photos (Shift selects a range), then put them into a country and city.
- **Countries you've been to**: asked on first open and shown as "20 / 195 countries". Click the numbers to change them. Countries with photos count automatically.
- **Share** one country or one city as a picture (1080×1350, sized for Instagram) through the Mac share menu (AirDrop, Messages, Photos…).
- **Desktop widget**: countries, photos, videos, memories.
- Hand gestures and the camera are switched off in the app for now.

Build it:

```bash
./mac/fetch-vendor.sh
```

Then open `mac/Footprint.xcodeproj` in Xcode and press Run. The first command only needs to run once; it downloads three.js, d3, the globe textures and the font into `mac/vendor`.

The widget needs an Apple developer team. In Xcode ▸ Signing & Capabilities, pick your team for both targets (`Footprint` and `FootprintWidget`), add **App Groups** with `group.com.willietengg.footprint`, and the widget will show your real numbers.

For development: `WT_SELFTEST=1 mac/build/Build/Products/Debug/Footprint.app/Contents/MacOS/Footprint` imports test photos and a test video, checks where they were sorted, then removes them.

## License

Code by [@willietengg](https://github.com/willietengg), under the [MIT License](LICENSE): you can use, change and share it for free, including commercially, as long as you keep the copyright notice.

Data and tools from others keep their own terms:

- Satellite imagery: Esri World Imagery (credited at the bottom left of the page; use follows Esri's terms)
- Countries and cities: Natural Earth (public domain)
- Globe textures: three-globe example images (MIT)
- 3D: three.js (MIT); map projection: d3-geo (ISC), topojson-client (ISC), world-atlas (ISC)
- Hand tracking: Google MediaPipe (Apache 2.0)
