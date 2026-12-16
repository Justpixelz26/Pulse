import sys, json
import numpy as np, cv2
from PIL import Image

CREAM_SHADOW = np.array([208, 190, 178], float)   # warm shadow
CREAM_MID    = np.array([245, 237, 229], float)
CREAM_HI     = np.array([255, 252, 248], float)
CHEEK        = np.array([255, 150, 140], float)

def ellipse_mask(shape, cx, cy, rx, ry, ang=0):
    m = np.zeros(shape[:2], np.uint8)
    cv2.ellipse(m, (int(cx), int(cy)), (int(rx), int(ry)), ang, 0, 360, 255, -1)
    return m > 0

def recolor(src, dst, keep=[], cream=[], cheeks=[], small_keep=0.02, red_to_cream=True, gamma=1.25, rh=12, gold_s=0.3, red_s=0.12, dark_l=0.30, coral_regions=[], grow=11, use_hull=False, over_regions=None):
    im = Image.open(src).convert("RGBA")
    a = np.array(im).astype(float)
    rgb = a[..., :3].astype(np.uint8)
    alpha = a[..., 3]
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV).astype(float)
    H, S, V = hsv[..., 0], hsv[..., 1] / 255, hsv[..., 2] / 255
    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB).astype(float)
    L = lab[..., 0] / 255
    vis = alpha > 8
    dark = L < dark_l
    red = vis & ((H < rh) | (H > 160)) & (S > red_s) & ~dark
    gold = vis & (H >= 12) & (H <= 34) & (S > gold_s)
    for k in coral_regions:
        gold |= vis & ellipse_mask(H.shape, *k) & (H >= 8) & (H <= 36) & (S > 0.1)
    blue = vis & (H >= 85) & (H <= 125) & (S > 0.15)
    keepm = np.zeros(red.shape, bool)
    for k in keep:
        keepm |= ellipse_mask(red.shape, *k)
    for k in cream:
        keepm &= ~ellipse_mask(red.shape, *k)
    # Regions: the largest strong-red component is the body; small ones are sparks.
    # Each region is hole-filled and slightly grown, then every red-tinted pixel
    # inside it is recoloured, so highlights and soft edges go with it.
    redish = vis & ((H < rh) | (H > 140)) & (S > 0.06) & ~dark
    n, lbl, stats, _ = cv2.connectedComponentsWithStats(red.astype(np.uint8), 8)
    total = red.sum()
    body_reg = np.zeros(red.shape, bool)
    spark_reg = np.zeros(red.shape, bool)
    k5 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (grow, grow))
    def filled(m, hull=False):
        m8 = m.astype(np.uint8) * 255
        cnts, _ = cv2.findContours(m8, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        f = np.zeros_like(m8)
        if hull:
            cnts = [cv2.convexHull(max(cnts, key=cv2.contourArea))]
        cv2.drawContours(f, cnts, -1, 255, -1)
        return cv2.dilate(f, k5) > 0
    for i in range(1, n):
        comp = lbl == i
        area = stats[i, cv2.CC_STAT_AREA]
        if area < 0.002 * total:
            continue
        if area < small_keep * total:
            spark_reg |= filled(comp)
        else:
            body_reg |= filled(comp, hull=use_hull)
    keepm |= spark_reg & ~body_reg
    red = redish & (body_reg | spark_reg)
    # Translucent arrow passing over the heart: show the heart there.
    over = blue & body_reg
    if over_regions is not None:
        om = np.zeros(red.shape, bool)
        for k in over_regions:
            om |= ellipse_mask(red.shape, *k)
        over &= om
    red |= over
    blue = blue & ~over
    out = a.copy()
    body = red & ~keepm
    keep_geo = np.zeros(red.shape, bool)
    for k in keep:
        keep_geo |= ellipse_mask(red.shape, *k)
    dk = vis & dark & ((H < 12) | (H > 160)) & (S > 0.2) & ~keep_geo
    out[..., :3][dk] = (np.stack([L[dk]]*3, -1) * 255 * 0.55 + 18)
    if red_to_cream and body.any():
        lo, hi = np.percentile(L[body], 3), np.percentile(L[body], 99)
        t = np.clip((L - lo) / max(hi - lo, 1e-3), 0, 1)
        t = t ** gamma
        c = np.where((t < 0.5)[..., None],
                     CREAM_SHADOW + (CREAM_MID - CREAM_SHADOW) * (t / 0.5)[..., None],
                     CREAM_MID + (CREAM_HI - CREAM_MID) * ((t - 0.5) / 0.5)[..., None])
        out[..., :3][body] = c[body]
    # Kept red becomes Pulse coral, keeping its shading.
    kr = red & keepm
    if kr.any():
        hsv2 = hsv.copy()
        hsv2[..., 0][kr] = 1
        hsv2[..., 1][kr] = np.clip(hsv[..., 1][kr] * 0.92, 0, 255)
        out[..., :3][kr] = cv2.cvtColor(hsv2.astype(np.uint8), cv2.COLOR_HSV2RGB)[kr]
    # Gold coins and blue arrows become coral with the same shading.
    for m, sat, vb in ((gold, 0.72, 1.06), (blue, 0.7, 1.0)):
        if m.any():
            hsv3 = hsv.copy()
            hsv3[..., 0][m] = 3
            hsv3[..., 1][m] = np.clip(np.maximum(hsv[..., 1][m], 120) * sat, 0, 255)
            hsv3[..., 2][m] = np.clip(hsv[..., 2][m] * vb, 0, 255)
            out[..., :3][m] = cv2.cvtColor(hsv3.astype(np.uint8), cv2.COLOR_HSV2RGB)[m]
    # Soft coral cheeks on the cream face.
    for (cx, cy, rx, ry) in cheeks:
        m = np.zeros(red.shape, np.float32)
        cv2.ellipse(m, (cx, cy), (rx, ry), 0, 0, 360, 1.0, -1)
        m = cv2.GaussianBlur(m, (0, 0), max(rx, ry) * 0.35) * 0.55
        m = m * (alpha > 200)
        out[..., :3] = out[..., :3] * (1 - m[..., None]) + CHEEK * m[..., None]
    out[..., 3] = alpha
    Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), "RGBA").save(dst)

if __name__ == "__main__":
    cfg = json.loads(sys.argv[1])
    recolor(**cfg)
