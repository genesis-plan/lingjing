# 生成 PWA / 应用商店图标（零依赖：纯 zlib+struct 手写 PNG）
# 用途：把灵境·课室打包成可安装 APP（PWA / 原生壳都要用）时的图标源。
# 画面：镜框（环）+ 镜中一点 + 右下对话框尾 + 第二道弧＝「他开口了」。
# 运行：python tools/make_icons.py   （在仓库根目录执行，输出到 public/icons/）
import zlib, struct, math, os

BG_FROM = (0x26, 0x21, 0x5C)   # 靛蓝深
BG_TO = (0x53, 0x4A, 0xB7)     # 靛蓝亮
AMBER = (0xFA, 0xC7, 0x75)     # 琥珀（镜框）
CREAM = (0xF3, 0xEC, 0xDC)     # 米白（镜中高光）


def write_png(path, w, h, px):
    raw = b''.join(b'\x00' + bytes(px[y * w * 4:(y + 1) * w * 4]) for y in range(h))

    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)

    hdr = struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)  # 8bit RGBA
    blob = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', hdr) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')
    with open(path, 'wb') as f:
        f.write(blob)


def render(size, maskable=False):
    S = size * 2                       # 2× 超采样（抗锯齿）
    pad = 0.22 if maskable else 0.0    # maskable 图标要留安全区，否则 Android 会裁掉
    hi = bytearray(S * S * 4)
    cx = S / 2
    cy = S / 2
    rad = S * (0.30 - pad * 0.35)

    for y in range(S):
        for x in range(S):
            X, Y = x + 0.5, y + 0.5
            t = (X + Y) / (2.0 * S)
            r = int(BG_FROM[0] + (BG_TO[0] - BG_FROM[0]) * t)
            g = int(BG_FROM[1] + (BG_TO[1] - BG_FROM[1]) * t)
            b = int(BG_FROM[2] + (BG_TO[2] - BG_FROM[2]) * t)

            d = math.hypot(X - cx, Y - cy)

            # 镜框（环）
            ring = abs(d - rad)
            if ring < S * 0.035:
                k = 1 - ring / (S * 0.035)
                r = int(r + (AMBER[0] - r) * k)
                g = int(g + (AMBER[1] - g) * k)
                b = int(b + (AMBER[2] - b) * k)

            # 镜中的一点
            if d < S * 0.085:
                r, g, b = CREAM

            # 对话框尾（右下小椭圆）
            tx, ty = cx + rad * 0.72, cy + rad * 0.72
            if (X - tx) ** 2 / (S * 0.055) ** 2 + (Y - ty) ** 2 / (S * 0.075) ** 2 < 1:
                r, g, b = AMBER

            # 第二道弧（他开口了）——只画右下 70°，避免变成八卦
            if abs(d - rad * 1.32) < S * 0.022:
                ang = math.degrees(math.atan2(Y - cy, X - cx))
                if -6 < ang < 62:
                    r = int(r + (AMBER[0] - r) * 0.75)
                    g = int(g + (AMBER[1] - g) * 0.75)
                    b = int(b + (AMBER[2] - b) * 0.75)

            i = (y * S + x) * 4
            hi[i], hi[i + 1], hi[i + 2], hi[i + 3] = r, g, b, 255

    # 2×2 下采样
    out = bytearray(size * size * 4)
    for y in range(size):
        for x in range(size):
            acc = [0, 0, 0]
            for dy in range(2):
                for dx in range(2):
                    i = (((y * 2 + dy) * S) + x * 2 + dx) * 4
                    acc[0] += hi[i]
                    acc[1] += hi[i + 1]
                    acc[2] += hi[i + 2]
            o = (y * size + x) * 4
            out[o], out[o + 1], out[o + 2], out[o + 3] = acc[0] // 4, acc[1] // 4, acc[2] // 4, 255
    return out


def main():
    outdir = os.path.join('public', 'icons')
    os.makedirs(outdir, exist_ok=True)
    jobs = [
        ('icon-192.png', 192, False),          # PWA 必需
        ('icon-512.png', 512, False),          # PWA 必需 / 商店图标源
        ('icon-maskable-512.png', 512, True),  # Android 自适应图标
        ('apple-touch-icon.png', 180, False),  # iOS 添加到主屏幕
    ]
    for name, size, maskable in jobs:
        path = os.path.join(outdir, name)
        write_png(path, size, size, render(size, maskable))
        print('  写出 %-24s %d×%d  %d 字节' % (path, size, size, os.path.getsize(path)))


if __name__ == '__main__':
    main()