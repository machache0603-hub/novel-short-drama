"""检查本地性能夹具收到的每张截图；Pillow 仅使用验收机已有安装，不是应用依赖。
python scripts/canvas-zoom-frames.py <某轮证据目录>
原生 screencast 可能合并帧，不能据此声称覆盖了所有合成帧。疑似空白须查看截图。
"""
import bisect
import json
import sys
from pathlib import Path
from PIL import Image


def analyze(folder):
    data = json.loads((folder / 'observed.json').read_text(encoding='utf-8'))
    views = data['viewportEvents']
    times = [v['at'] for v in views]
    first_load, ratios = {}, {}
    for load in data['loads']:
        first_load.setdefault(load['id'], load['at'])
        ratios[load['id']] = load['width'] / load['height']
    nodes = [n for n in data['nodes'] if n['role'] == 'image' and n['id'] in ratios]
    suspects, checks = [], 0
    for f in data['framesMetadata']:
        path = folder / 'frames' / f"{f['index']:05d}.jpg"
        if not path.exists():
            continue
        index = bisect.bisect_right(times, f['at']) - 1
        if index < 0:
            continue
        with Image.open(path) as opened:
            image = opened.convert('RGB')
            # 绘制回执可能晚于主线程视角事件，用全局着色匹配选择最近三份视角。
            # 不是逐图挑位置；整帧空白不会被其他视角通过。
            candidates = []
            for view in views[max(0, index - 2):index + 1]:
                points = []
                for n in nodes:
                    if first_load[n['id']] + 100 > f['at']:
                        continue
                    x = round((n['x'] + 118 - view['x']) * view['zoom'])
                    y = round((n['y'] + (234 / ratios[n['id']] + 2) / 2 - view['y']) * view['zoom'])
                    # 不把固定顶栏、工具栏、浏览器视口外部误判为空白卡片。
                    if not (80 < x < 1410 and 115 < y < 920):
                        continue
                    colored = False
                    for dx, dy in ((0, 0), (-2, 0), (2, 0), (0, -2), (0, 2)):
                        pixel = image.getpixel((x + dx, y + dy))
                        colored |= max(pixel) - min(pixel) > 45 and max(pixel) > 90
                    points.append((n['id'], x, y, colored))
                if points:
                    candidates.append(points)
            if not candidates:
                continue
            points = max(candidates, key=lambda p: sum(v[3] for v in p) / len(p))
            checks += len(points)
            blank = [p for p in points if not p[3]]
            if blank:
                suspects.append({'frame': f['index'], 'at': f['at'], 'checked': len(points), 'blank': blank})
    result = {'receivedFrames': len(data['framesMetadata']), 'cardFrameChecks': checks,
              'suspectFrames': len(suspects), 'suspects': suspects,
              'coverage': '全部收到的截图中、已经加载的可见图片中心；排除固定工具栏；不覆盖未收到的合成帧'}
    (folder / 'flicker.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({k: v for k, v in result.items() if k != 'suspects'}, ensure_ascii=False))


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    root = Path(sys.argv[1])
    for directory in sorted(root.iterdir()):
        if directory.is_dir() and (directory / 'observed.json').exists():
            analyze(directory)
