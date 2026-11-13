'use strict';

// User-provided Windows browser declarations and WebGL identifiers.
const USER_AGENTS = [
  "150.0.7871.224",
  "150.0.7871.102",
  "150.0.7871.114",
  "150.0.7871.46",
  "150.0.7871.100",
  "150.0.7871.24",
  "152.0.7977.83",
  "152.0.7977.65",
  "152.0.7977.76",
  "152.0.7977.66",
  "151.0.7922.47",
  "152.0.7977.42",
  "151.0.7922.172",
  "151.0.7922.169",
  "150.0.7871.47",
  "150.0.7871.115",
  "150.0.7871.101",
  "151.0.7922.170",
  "151.0.7922.34",
  "151.0.7922.173",
  "151.0.7922.109",
  "151.0.7922.76",
  "151.0.7922.171",
  "151.0.7922.176",
  "152.0.7977.75",
  "152.0.7977.78",
  "152.0.7977.64"
].map(version => {
  const value = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Safari/537.36`;
  return { id: value, label: `Chrome ${version}`, value };
});

const EXTRA_WEBGL_PROFILES = [
  {
    "id": "provided-webgl-1",
    "label": "NVIDIA GeForce GTX 1650 (0x00001F0A) · D3D11 · 1",
    "vendor": "Google Inc. (NVIDIA)",
    "renderer": "ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 (0x00001F0A) Direct3D11 vs_5_0 ps_5_0, D3D11)",
    "discrete": true
  },
  {
    "id": "provided-webgl-2",
    "label": "NVIDIA GeForce GTX 960 · D3D9 · 2",
    "vendor": "Google Inc. (NVIDIA)",
    "renderer": "ANGLE (NVIDIA, NVIDIA GeForce GTX 960 Direct3D9Ex vs_3_0 ps_3_0, nvldumd.dll-27.21.14.5709)",
    "discrete": true
  },
  {
    "id": "provided-webgl-3",
    "label": "AMD Radeon RX 6500 XT · D3D11 · 3",
    "vendor": "Google Inc. (AMD)",
    "renderer": "ANGLE (AMD, AMD Radeon RX 6500 XT Direct3D11 vs_5_0 ps_5_0, D3D11-31.0.12019.5007)",
    "discrete": true
  },
  {
    "id": "provided-webgl-4",
    "label": "Intel(R) HD Graphics 630 · D3D11 · 4",
    "vendor": "Google Inc. (Intel)",
    "renderer": "ANGLE (Intel, Intel(R) HD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11-21.20.16.4627)",
    "discrete": false
  },
  {
    "id": "provided-webgl-5",
    "label": "AMD Radeon RX 580 2048SP · D3D11 · 5",
    "vendor": "Google Inc. (AMD)",
    "renderer": "ANGLE (AMD, AMD Radeon RX 580 2048SP Direct3D11 vs_5_0 ps_5_0, D3D11-26.20.12028.2)",
    "discrete": true
  },
  {
    "id": "provided-webgl-6",
    "label": "Radeon RX550/550 Series · D3D11 · 6",
    "vendor": "Google Inc. (AMD)",
    "renderer": "ANGLE (AMD, Radeon RX550/550 Series Direct3D11 vs_5_0 ps_5_0, D3D11-26.20.11015.5009)",
    "discrete": true
  },
  {
    "id": "provided-webgl-7",
    "label": "NVIDIA GeForce GT 1030 · D3D9 · 7",
    "vendor": "Google Inc. (NVIDIA)",
    "renderer": "ANGLE (NVIDIA, NVIDIA GeForce GT 1030 Direct3D9Ex vs_3_0 ps_3_0, nvd3dumx.dll-30.0.14.7411)",
    "discrete": true
  },
  {
    "id": "provided-webgl-8",
    "label": "NVIDIA GeForce RTX 4060 Ti · D3D11 · 8",
    "vendor": "Google Inc. (NVIDIA)",
    "renderer": "ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Ti Direct3D11 vs_5_0 ps_5_0, D3D11-31.0.15.3699)",
    "discrete": true
  },
  {
    "id": "provided-webgl-9",
    "label": "AMD Radeon (TM) R9 370 Series · D3D11 · 9",
    "vendor": "Google Inc. (AMD)",
    "renderer": "ANGLE (AMD, AMD Radeon (TM) R9 370 Series Direct3D11 vs_5_0 ps_5_0, D3D11-23.20.15015.1002)",
    "discrete": true
  },
  {
    "id": "provided-webgl-10",
    "label": "NVIDIA Quadro P600 · D3D11 · 10",
    "vendor": "Google Inc. (NVIDIA)",
    "renderer": "ANGLE (NVIDIA, NVIDIA Quadro P600 Direct3D11 vs_5_0 ps_5_0, D3D11-26.21.14.4250)",
    "discrete": true
  },
  {
    "id": "provided-webgl-11",
    "label": "Intel(R) HD Graphics 520 · D3D11 · 11",
    "vendor": "Google Inc. (Intel)",
    "renderer": "ANGLE (Intel, Intel(R) HD Graphics 520 Direct3D11 vs_5_0 ps_5_0, D3D11-22.20.16.4836)",
    "discrete": false
  },
  {
    "id": "provided-webgl-12",
    "label": "Intel(R) HD Graphics · D3D11 · 12",
    "vendor": "Google Inc. (Intel)",
    "renderer": "ANGLE (Intel, Intel(R) HD Graphics Direct3D11 vs_5_0 ps_5_0, D3D11-10.18.10.3574)",
    "discrete": false
  },
  {
    "id": "provided-webgl-13",
    "label": "AMD Radeon(TM) R7 Graphics · D3D11 · 13",
    "vendor": "Google Inc. (AMD)",
    "renderer": "ANGLE (AMD, AMD Radeon(TM) R7 Graphics Direct3D11 vs_5_0 ps_5_0, D3D11-22.19.162.4)",
    "discrete": true
  },
  {
    "id": "provided-webgl-14",
    "label": "NVIDIA GeForce GTX 950 · D3D11 · 14",
    "vendor": "Google Inc. (NVIDIA)",
    "renderer": "ANGLE (NVIDIA, NVIDIA GeForce GTX 950 Direct3D11 vs_5_0 ps_5_0, D3D11-26.21.14.4259)",
    "discrete": true
  },
  {
    "id": "provided-webgl-15",
    "label": "NVIDIA GeForce GTX 1660 Ti · D3D11 · 15",
    "vendor": "Google Inc. (NVIDIA)",
    "renderer": "ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 Ti Direct3D11 vs_5_0 ps_5_0, D3D11-31.0.15.3126)",
    "discrete": true
  },
  {
    "id": "provided-webgl-16",
    "label": "Radeon RX 560 Series · D3D11 · 16",
    "vendor": "Google Inc. (AMD)",
    "renderer": "ANGLE (AMD, Radeon RX 560 Series Direct3D11 vs_5_0 ps_5_0, D3D11-31.0.14046.0)",
    "discrete": true
  },
  {
    "id": "provided-webgl-17",
    "label": "AMD Radeon(TM) Vega 3 Mobile Graphics (0x000015DD) · D3D11 · 17",
    "vendor": "Google Inc. (AMD)",
    "renderer": "ANGLE (AMD, AMD Radeon(TM) Vega 3 Mobile Graphics (0x000015DD) Direct3D11 vs_5_0 ps_5_0, D3D11)",
    "discrete": true
  },
  {
    "id": "provided-webgl-18",
    "label": "Intel(R) HD Graphics · D3D11 · 18",
    "vendor": "Google Inc. (Intel)",
    "renderer": "ANGLE (Intel, Intel(R) HD Graphics Direct3D11 vs_5_0 ps_5_0)",
    "discrete": false
  },
  {
    "id": "provided-webgl-19",
    "label": "AMD Radeon RX 6500 XT · D3D9 · 19",
    "vendor": "Google Inc. (AMD)",
    "renderer": "ANGLE (AMD, AMD Radeon RX 6500 XT Direct3D9Ex vs_3_0 ps_3_0, aticfx32.dll-31.0.21031.1005)",
    "discrete": true
  },
  {
    "id": "provided-webgl-20",
    "label": "Intel(R) UHD Graphics 610 · D3D11 · 20",
    "vendor": "Google Inc. (Intel)",
    "renderer": "ANGLE (Intel, Intel(R) UHD Graphics 610 Direct3D11 vs_5_0 ps_5_0, D3D11-27.20.100.9316)",
    "discrete": false
  },
  {
    "id": "provided-webgl-21",
    "label": "NVIDIA GeForce GTX 1650 · D3D11 · 21",
    "vendor": "Google Inc. (NVIDIA)",
    "renderer": "ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 Direct3D11 vs_5_0 ps_5_0, D3D11-31.0.15.3623)",
    "discrete": true
  },
  {
    "id": "provided-webgl-22",
    "label": "Intel(R) HD Graphics 620 · D3D11 · 22",
    "vendor": "Google Inc. (Intel)",
    "renderer": "ANGLE (Intel, Intel(R) HD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11-25.20.100.6618)",
    "discrete": false
  },
  {
    "id": "provided-webgl-23",
    "label": "Radeon (TM) RX 480 Graphics · D3D11 · 23",
    "vendor": "Google Inc. (AMD)",
    "renderer": "ANGLE (AMD, Radeon (TM) RX 480 Graphics Direct3D11 vs_5_0 ps_5_0, D3D11-31.0.21001.45002)",
    "discrete": true
  },
  {
    "id": "provided-webgl-24",
    "label": "Radeon RX 590 Series · D3D11 · 24",
    "vendor": "Google Inc. (AMD)",
    "renderer": "ANGLE (AMD, Radeon RX 590 Series Direct3D11 vs_5_0 ps_5_0, D3D11)",
    "discrete": true
  },
  {
    "id": "provided-webgl-25",
    "label": "Intel(R) Iris(R) Graphics 540 · D3D11 · 25",
    "vendor": "Google Inc. (Intel)",
    "renderer": "ANGLE (Intel, Intel(R) Iris(R) Graphics 540 Direct3D11 vs_5_0 ps_5_0, D3D11-30.0.101.1340)",
    "discrete": false
  },
  {
    "id": "provided-webgl-26",
    "label": "NVIDIA GeForce RTX 2070 SUPER · D3D11 · 26",
    "vendor": "Google Inc. (NVIDIA)",
    "renderer": "ANGLE (NVIDIA, NVIDIA GeForce RTX 2070 SUPER Direct3D11 vs_5_0 ps_5_0, D3D11)",
    "discrete": true
  },
  {
    "id": "provided-webgl-27",
    "label": "Intel(R) UHD Graphics 610 · D3D9 · 27",
    "vendor": "Google Inc. (Intel)",
    "renderer": "ANGLE (Intel, Intel(R) UHD Graphics 610 Direct3D9Ex vs_3_0 ps_3_0, igdumdim64.dll-21.20.16.5077)",
    "discrete": false
  },
  {
    "id": "provided-webgl-28",
    "label": "NVIDIA GeForce GT 720 · D3D11 · 28",
    "vendor": "Google Inc. (NVIDIA)",
    "renderer": "ANGLE (NVIDIA, NVIDIA GeForce GT 720 Direct3D11 vs_5_0 ps_5_0, D3D11-26.21.14.3086)",
    "discrete": true
  },
  {
    "id": "provided-webgl-29",
    "label": "NVIDIA GeForce GTX 650 · D3D11 · 29",
    "vendor": "Google Inc. (NVIDIA)",
    "renderer": "ANGLE (NVIDIA, NVIDIA GeForce GTX 650 Direct3D11 vs_5_0 ps_5_0, D3D11-26.21.14.3200)",
    "discrete": true
  },
  {
    "id": "provided-webgl-30",
    "label": "AMD Radeon R7 Graphics · D3D11 · 30",
    "vendor": "Google Inc. (AMD)",
    "renderer": "ANGLE (AMD, AMD Radeon R7 Graphics Direct3D11 vs_5_0 ps_5_0, D3D11-26.20.15029.27017)",
    "discrete": true
  },
  {
    "id": "provided-webgl-31",
    "label": "NVIDIA GeForce GTX 650 · D3D11 · 31",
    "vendor": "Google Inc. (NVIDIA)",
    "renderer": "ANGLE (NVIDIA, NVIDIA GeForce GTX 650 Direct3D11 vs_5_0 ps_5_0, D3D11-30.0.14.7304)",
    "discrete": true
  },
  {
    "id": "provided-webgl-32",
    "label": "Intel(R) UHD Graphics · D3D11 · 32",
    "vendor": "Google Inc. (Intel)",
    "renderer": "ANGLE (Intel, Intel(R) UHD Graphics Direct3D11 vs_5_0 ps_5_0, D3D11-27.20.100.9168)",
    "discrete": false
  },
  {
    "id": "provided-webgl-33",
    "label": "AMD Radeon RX 6700 XT · D3D11 · 33",
    "vendor": "Google Inc. (AMD)",
    "renderer": "ANGLE (AMD, AMD Radeon RX 6700 XT Direct3D11 vs_5_0 ps_5_0, D3D11-31.0.21029.1006)",
    "discrete": true
  },
  {
    "id": "provided-webgl-34",
    "label": "Radeon RX 570 Series · D3D9 · 34",
    "vendor": "Google Inc. (AMD)",
    "renderer": "ANGLE (AMD, Radeon RX 570 Series Direct3D9Ex vs_3_0 ps_3_0, aticfx32.dll)",
    "discrete": true
  },
  {
    "id": "provided-webgl-35",
    "label": "NVIDIA GeForce RTX 3050 Laptop GPU · D3D11 · 35",
    "vendor": "Google Inc. (NVIDIA)",
    "renderer": "ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11-31.0.15.1720)",
    "discrete": true
  },
  {
    "id": "provided-webgl-36",
    "label": "Intel(R) HD Graphics 4000 · D3D11 · 36",
    "vendor": "Google Inc. (Intel)",
    "renderer": "ANGLE (Intel, Intel(R) HD Graphics 4000 Direct3D11 vs_5_0 ps_5_0, D3D11-9.18.13.4052)",
    "discrete": false
  },
  {
    "id": "provided-webgl-37",
    "label": "AMD Radeon R7 350 Series · D3D11 · 37",
    "vendor": "Google Inc. (AMD)",
    "renderer": "ANGLE (AMD, AMD Radeon R7 350 Series Direct3D11 vs_5_0 ps_5_0, D3D11-25.20.15003.5010)",
    "discrete": true
  },
  {
    "id": "provided-webgl-38",
    "label": "AMD Radeon (TM) R6 Graphics (0x00009874) · D3D11 · 38",
    "vendor": "Google Inc. (AMD)",
    "renderer": "ANGLE (AMD, AMD Radeon (TM) R6 Graphics (0x00009874) Direct3D11 vs_5_0 ps_5_0, D3D11)",
    "discrete": true
  },
  {
    "id": "provided-webgl-39",
    "label": "NVIDIA GeForce GTX 750 · D3D11 · 39",
    "vendor": "Google Inc. (NVIDIA)",
    "renderer": "ANGLE (NVIDIA, NVIDIA GeForce GTX 750 Direct3D11 vs_5_0 ps_5_0, D3D11-31.0.15.2824)",
    "discrete": true
  },
  {
    "id": "provided-webgl-40",
    "label": "NVIDIA GeForce GTX 1650 SUPER · D3D11 · 40",
    "vendor": "Google Inc. (NVIDIA)",
    "renderer": "ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 SUPER Direct3D11 vs_5_0 ps_5_0, D3D11-31.0.15.2756)",
    "discrete": true
  },
  {
    "id": "provided-webgl-41",
    "label": "AMD Radeon RX 6600 XT · D3D11 · 41",
    "vendor": "Google Inc. (AMD)",
    "renderer": "ANGLE (AMD, AMD Radeon RX 6600 XT Direct3D11 vs_5_0 ps_5_0, D3D11-31.0.12027.9001)",
    "discrete": true
  },
  {
    "id": "provided-webgl-42",
    "label": "Intel(R) HD Graphics · D3D11 · 42",
    "vendor": "Google Inc. (Intel)",
    "renderer": "ANGLE (Intel, Intel(R) HD Graphics Direct3D11 vs_5_0 ps_5_0, D3D11-10.18.15.4248)",
    "discrete": false
  },
  {
    "id": "provided-webgl-43",
    "label": "Intel(R) UHD Graphics 770 · D3D11 · 43",
    "vendor": "Google Inc. (Intel)",
    "renderer": "ANGLE (Intel, Intel(R) UHD Graphics 770 Direct3D11 vs_5_0 ps_5_0, D3D11-31.0.101.4577)",
    "discrete": false
  },
  {
    "id": "provided-webgl-44",
    "label": "Radeon Pro 560X · D3D11 · 44",
    "vendor": "Google Inc. (AMD)",
    "renderer": "ANGLE (AMD, Radeon Pro 560X Direct3D11 vs_5_0 ps_5_0, D3D11-26.20.13001.53002)",
    "discrete": true
  },
  {
    "id": "provided-webgl-45",
    "label": "Intel(R) HD Graphics 5500 · D3D11 · 45",
    "vendor": "Google Inc. (Intel)",
    "renderer": "ANGLE (Intel, Intel(R) HD Graphics 5500 Direct3D11 vs_5_0 ps_5_0, D3D11-10.18.14.4062)",
    "discrete": false
  },
  {
    "id": "provided-webgl-46",
    "label": "NVIDIA GeForce 505 · D3D9 · 46",
    "vendor": "Google Inc. (NVIDIA)",
    "renderer": "ANGLE (NVIDIA, NVIDIA GeForce 505 Direct3D9Ex vs_3_0 ps_3_0, nvd3dum.dll-9.18.13.2063)",
    "discrete": true
  },
  {
    "id": "provided-webgl-47",
    "label": "Intel(R) HD Graphics 4000 · D3D11 · 47",
    "vendor": "Google Inc. (Intel)",
    "renderer": "ANGLE (Intel, Intel(R) HD Graphics 4000 Direct3D11 vs_5_0 ps_5_0, D3D11-22.21.13.8554)",
    "discrete": false
  },
  {
    "id": "provided-webgl-48",
    "label": "Intel(R) HD Graphics 4600 · D3D11 · 48",
    "vendor": "Google Inc. (Intel)",
    "renderer": "ANGLE (Intel, Intel(R) HD Graphics 4600 Direct3D11 vs_5_0 ps_5_0, D3D11-20.19.15.4509)",
    "discrete": false
  },
  {
    "id": "provided-webgl-49",
    "label": "NVIDIA GeForce RTX 2060 · D3D11 · 49",
    "vendor": "Google Inc. (NVIDIA)",
    "renderer": "ANGLE (NVIDIA, NVIDIA GeForce RTX 2060 Direct3D11 vs_5_0 ps_5_0, D3D11-30.0.15.1298)",
    "discrete": true
  },
  {
    "id": "provided-webgl-50",
    "label": "NVIDIA TITAN Xp COLLECTORS EDITION · D3D11 · 50",
    "vendor": "Google Inc. (NVIDIA)",
    "renderer": "ANGLE (NVIDIA, NVIDIA TITAN Xp COLLECTORS EDITION Direct3D11 vs_5_0 ps_5_0, D3D11)",
    "discrete": true
  }
];

const SCREEN_DIMENSIONS = [[800,600],[1024,768],[1280,800],[1280,960],[1280,1024],[1360,768],[1400,900],[1400,1050],[1600,900],[1600,1200],[1920,1080],[1920,1200],[2304,1440],[2048,1152],[2560,1440],[2560,1600],[2880,1800],[5120,2880]];
const SCREEN_SCALES = [1, 1.25, 1.5, 2, 2.5, 3];
module.exports = { USER_AGENTS, EXTRA_WEBGL_PROFILES, SCREEN_DIMENSIONS, SCREEN_SCALES };
