#pragma once

#include <windows.h>
#include <gdiplus.h>
#include <cmath>

namespace aether_art {

inline float lerp_f(float a, float b, float t) {
    return a + (b - a) * t;
}

inline void draw_rounded_rect_path(Gdiplus::GraphicsPath& path, float x, float y, float w, float h, float r) {
    float d = r * 2.0f;
    if (d > w) d = w;
    if (d > h) d = h;
    path.Reset();
    path.AddArc(x, y, d, d, 180.0f, 90.0f);
    path.AddArc(x + w - d, y, d, d, 270.0f, 90.0f);
    path.AddArc(x + w - d, y + h - d, d, d, 0.0f, 90.0f);
    path.AddArc(x, y + h - d, d, d, 90.0f, 90.0f);
    path.CloseFigure();
}

inline void draw_single_lily(
    Gdiplus::Graphics& g,
    float cx,
    float cy,
    float radius,
    float timeSec,
    float phaseOffset,
    int baseAlpha)
{
    constexpr float kPi = 3.1415926535f;
    const float breathe = 1.0f + 0.045f * std::sin(timeSec * 1.15f + phaseOffset);
    const float rotDeg = (timeSec * 2.4f) + phaseOffset * 18.0f;
    const float driftX = std::sin(timeSec * 0.7f + phaseOffset) * 3.0f;
    const float driftY = std::cos(timeSec * 0.85f + phaseOffset * 1.3f) * 3.0f;

    Gdiplus::GraphicsState saved = g.Save();
    g.TranslateTransform(cx + driftX, cy + driftY);
    g.RotateTransform(rotDeg);
    g.ScaleTransform(breathe, breathe);

    // Subtle soft radial halo behind the flower
    {
        Gdiplus::GraphicsPath halo;
        halo.AddEllipse(-radius * 1.25f, -radius * 1.25f, radius * 2.5f, radius * 2.5f);
        Gdiplus::PathGradientBrush pgb(&halo);
        pgb.SetCenterPoint(Gdiplus::PointF(0.0f, 0.0f));
        pgb.SetCenterColor(Gdiplus::Color(static_cast<BYTE>(baseAlpha / 3), 167, 139, 250));
        Gdiplus::Color outerCol(0, 124, 58, 237);
        INT cnt = 1;
        pgb.SetSurroundColors(&outerCol, &cnt);
        g.FillPath(&pgb, &halo);
    }

    // 6 translucent curved lily petals (outer trio + slightly smaller inner trio)
    for (int i = 0; i < 6; ++i) {
        const bool inner = (i % 2 == 1);
        const float angle = static_cast<float>(i) * 60.0f + std::sin(timeSec * 0.9f + phaseOffset + i) * 2.2f;
        const float pLen = radius * (inner ? 0.90f : 1.05f);
        const float pWid = radius * (inner ? 0.30f : 0.35f);

        Gdiplus::GraphicsState ps = g.Save();
        g.RotateTransform(angle);

        Gdiplus::GraphicsPath petal;
        petal.StartFigure();
        petal.AddBezier(
            0.0f, 0.0f,
            -pWid, -pLen * 0.34f,
            -pWid * 0.62f, -pLen * 0.80f,
            0.0f, -pLen);
        petal.AddBezier(
            0.0f, -pLen,
            pWid * 0.62f, -pLen * 0.80f,
            pWid, -pLen * 0.34f,
            0.0f, 0.0f);
        petal.CloseFigure();

        const BYTE fillA = static_cast<BYTE>(inner ? (baseAlpha * 82) / 100 : (baseAlpha * 64) / 100);
        const BYTE tipA = static_cast<BYTE>((fillA * 38) / 100);
        Gdiplus::LinearGradientBrush pBrush(
            Gdiplus::PointF(0.0f, 0.0f),
            Gdiplus::PointF(0.0f, -pLen),
            inner ? Gdiplus::Color(fillA, 196, 181, 253) : Gdiplus::Color(fillA, 139, 92, 246),
            Gdiplus::Color(tipA, 221, 214, 254));
        g.FillPath(&pBrush, &petal);

        Gdiplus::Pen rimPen(Gdiplus::Color(static_cast<BYTE>(baseAlpha / 2), 233, 213, 255), 1.0f);
        g.DrawPath(&rimPen, &petal);

        // Center vein inside petal
        Gdiplus::Pen veinPen(Gdiplus::Color(static_cast<BYTE>(baseAlpha / 3), 245, 243, 255), 0.9f);
        g.DrawLine(&veinPen, 0.0f, -radius * 0.10f, 0.0f, -pLen * 0.72f);

        g.Restore(ps);
    }

    // Golden stamens + anthers
    for (int s = 0; s < 6; ++s) {
        const float sa = (static_cast<float>(s) * 60.0f + 30.0f) * (kPi / 180.0f);
        const float len = radius * 0.36f;
        const float sx = std::cos(sa) * len;
        const float sy = std::sin(sa) * len;

        Gdiplus::Pen stamPen(Gdiplus::Color(static_cast<BYTE>((baseAlpha * 85) / 100), 253, 224, 71), 1.15f);
        g.DrawLine(&stamPen, 0.0f, 0.0f, sx, sy);

        Gdiplus::SolidBrush antherBrush(Gdiplus::Color(static_cast<BYTE>(baseAlpha), 250, 204, 21));
        g.FillEllipse(&antherBrush, sx - 2.2f, sy - 2.2f, 4.4f, 4.4f);
    }

    // Warm golden center pistil
    Gdiplus::SolidBrush coreBrush(Gdiplus::Color(static_cast<BYTE>(baseAlpha), 254, 240, 138));
    g.FillEllipse(&coreBrush, -3.5f, -3.5f, 7.0f, 7.0f);

    g.Restore(saved);
}

inline void paint_aether_canvas_background(
    Gdiplus::Graphics& g,
    int width,
    int height,
    float timeSec)
{
    g.SetSmoothingMode(Gdiplus::SmoothingModeAntiAlias);
    g.SetTextRenderingHint(Gdiplus::TextRenderingHintClearTypeGridFit);

    // Rich dark-purple gradient base (#0f101a -> #18132b)
    Gdiplus::LinearGradientBrush bgBrush(
        Gdiplus::PointF(0.0f, 0.0f),
        Gdiplus::PointF(static_cast<float>(width), static_cast<float>(height)),
        Gdiplus::Color(255, 15, 16, 26),
        Gdiplus::Color(255, 24, 19, 43));
    g.FillRectangle(&bgBrush, 0, 0, width, height);

    // Ambient violet nebula glow on left/top
    {
        Gdiplus::GraphicsPath glow;
        glow.AddEllipse(-90.0f, -80.0f, 380.0f, 360.0f);
        Gdiplus::PathGradientBrush gb(&glow);
        gb.SetCenterPoint(Gdiplus::PointF(95.0f, 95.0f));
        gb.SetCenterColor(Gdiplus::Color(48, 139, 92, 246));
        Gdiplus::Color edgeCol(0, 15, 16, 26);
        INT cnt = 1;
        gb.SetSurroundColors(&edgeCol, &cnt);
        g.FillPath(&gb, &glow);
    }

    // 3 generative violet lilies placed softly across left/lower-right frame
    draw_single_lily(g, 84.0f, 250.0f, 78.0f, timeSec, 0.2f, 140);
    draw_single_lily(g, 492.0f, 82.0f, 64.0f, timeSec, 2.1f, 118);
    draw_single_lily(g, 514.0f, 294.0f, 52.0f, timeSec, 4.0f, 95);

    // Floating golden pollen motes
    for (int i = 0; i < 14; ++i) {
        const float seed = static_cast<float>(i);
        const float px = std::fmod(42.0f + seed * 41.0f + std::sin(timeSec * 0.45f + seed) * 16.0f, static_cast<float>(width));
        const float py = std::fmod(36.0f + seed * 29.0f + std::cos(timeSec * 0.55f + seed * 1.7f) * 14.0f, static_cast<float>(height));
        const float alphaF = 70.0f + 55.0f * (0.5f + 0.5f * std::sin(timeSec * 1.9f + seed * 2.3f));
        const float r = (i % 3 == 0) ? 2.1f : 1.4f;
        Gdiplus::SolidBrush moteBrush(Gdiplus::Color(static_cast<BYTE>(alphaF), 253, 224, 71));
        g.FillEllipse(&moteBrush, px - r, py - r, r * 2.0f, r * 2.0f);
    }

    // Subtle crisp glass border around window
    Gdiplus::Pen framePen(Gdiplus::Color(56, 167, 139, 250), 1.0f);
    g.DrawRectangle(&framePen, 0, 0, width - 1, height - 1);
}

inline void paint_aether_progress_bar(
    Gdiplus::Graphics& g,
    int x,
    int y,
    int w,
    int h,
    int percent)
{
    Gdiplus::GraphicsPath track;
    draw_rounded_rect_path(track, static_cast<float>(x), static_cast<float>(y), static_cast<float>(w), static_cast<float>(h), static_cast<float>(h) * 0.5f);

    Gdiplus::SolidBrush trackBrush(Gdiplus::Color(190, 26, 25, 44));
    g.FillPath(&trackBrush, &track);

    Gdiplus::Pen trackBorder(Gdiplus::Color(60, 167, 139, 250), 1.0f);
    g.DrawPath(&trackBorder, &track);

    const int clamped = (percent < 0) ? 0 : ((percent > 100) ? 100 : percent);
    if (clamped > 0) {
        int fillW = (w * clamped) / 100;
        if (fillW < h) fillW = h;
        if (fillW > w) fillW = w;
        Gdiplus::GraphicsPath fillPath;
        draw_rounded_rect_path(fillPath, static_cast<float>(x), static_cast<float>(y), static_cast<float>(fillW), static_cast<float>(h), static_cast<float>(h) * 0.5f);
        Gdiplus::LinearGradientBrush fillBrush(
            Gdiplus::PointF(static_cast<float>(x), static_cast<float>(y)),
            Gdiplus::PointF(static_cast<float>(x + w), static_cast<float>(y)),
            Gdiplus::Color(255, 139, 92, 246),
            Gdiplus::Color(255, 192, 132, 252));
        g.FillPath(&fillBrush, &fillPath);
    }
}

inline void paint_owner_button(const DRAWITEMSTRUCT* dis, bool primary, bool subtleClose = false) {
    if (!dis) return;
    HDC hdc = dis->hDC;
    RECT rc = dis->rcItem;
    const int w = rc.right - rc.left;
    const int h = rc.bottom - rc.top;

    Gdiplus::Graphics g(hdc);
    g.SetSmoothingMode(Gdiplus::SmoothingModeAntiAlias);
    g.SetTextRenderingHint(Gdiplus::TextRenderingHintClearTypeGridFit);

    // Fill button cell with matching dark canvas tone behind rounded pill
    Gdiplus::SolidBrush cellBg(Gdiplus::Color(255, 19, 18, 34));
    g.FillRectangle(&cellBg, 0, 0, w, h);

    const bool disabled = (dis->itemState & ODS_DISABLED) != 0;
    const bool pressed = (dis->itemState & ODS_SELECTED) != 0;

    Gdiplus::GraphicsPath pill;
    draw_rounded_rect_path(pill, 1.0f, 1.0f, static_cast<float>(w - 2), static_cast<float>(h - 2), subtleClose ? 9.0f : 11.0f);

    if (subtleClose) {
        Gdiplus::SolidBrush bg(pressed ? Gdiplus::Color(180, 74, 34, 62) : Gdiplus::Color(135, 36, 32, 58));
        g.FillPath(&bg, &pill);
        Gdiplus::Pen pen(Gdiplus::Color(70, 196, 181, 253), 1.0f);
        g.DrawPath(&pen, &pill);
    } else if (primary) {
        if (disabled) {
            Gdiplus::SolidBrush bg(Gdiplus::Color(255, 58, 49, 92));
            g.FillPath(&bg, &pill);
        } else {
            Gdiplus::LinearGradientBrush bg(
                Gdiplus::PointF(0.0f, 0.0f),
                Gdiplus::PointF(static_cast<float>(w), static_cast<float>(h)),
                pressed ? Gdiplus::Color(255, 109, 40, 217) : Gdiplus::Color(255, 139, 92, 246),
                pressed ? Gdiplus::Color(255, 91, 33, 182) : Gdiplus::Color(255, 168, 85, 247));
            g.FillPath(&bg, &pill);
        }
    } else {
        Gdiplus::SolidBrush bg(pressed ? Gdiplus::Color(255, 44, 41, 70) : Gdiplus::Color(255, 31, 29, 52));
        g.FillPath(&bg, &pill);
        Gdiplus::Pen pen(Gdiplus::Color(85, 167, 139, 250), 1.0f);
        g.DrawPath(&pen, &pill);
    }

    wchar_t text[128] = {};
    GetWindowTextW(dis->hwndItem, text, 128);
    Gdiplus::FontFamily fam(L"Segoe UI");
    Gdiplus::Font font(&fam, subtleClose ? 11.0f : 9.8f, primary ? Gdiplus::FontStyleBold : Gdiplus::FontStyleRegular, Gdiplus::UnitPoint);
    Gdiplus::StringFormat fmt;
    fmt.SetAlignment(Gdiplus::StringAlignmentCenter);
    fmt.SetLineAlignment(Gdiplus::StringAlignmentCenter);
    Gdiplus::SolidBrush txtBrush(
        disabled ? Gdiplus::Color(150, 196, 181, 253)
                 : (primary ? Gdiplus::Color(255, 255, 255, 255) : Gdiplus::Color(255, 232, 228, 255)));
    Gdiplus::RectF layout(0.0f, 0.0f, static_cast<float>(w), static_cast<float>(h));
    g.DrawString(text, -1, &font, layout, &fmt, &txtBrush);
}

}  // namespace aether_art
