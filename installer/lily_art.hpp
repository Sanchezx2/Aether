#pragma once

#include <windows.h>
#include <gdiplus.h>
#include <cmath>
#include <string>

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

enum class SplitButtonKind { Primary, Secondary, CloseCircle };

inline void paint_split_pane_background(
    Gdiplus::Graphics& g,
    int width,
    int height,
    int splitX,
    float timeSec)
{
    g.SetSmoothingMode(Gdiplus::SmoothingModeAntiAlias);
    g.SetTextRenderingHint(Gdiplus::TextRenderingHintClearTypeGridFit);

    // Left panel (0..splitX): atmospheric obsidian-violet + subtle botanical silhouettes + Espeon radial halo
    {
        Gdiplus::GraphicsState ls = g.Save();
        g.SetClip(Gdiplus::Rect(0, 0, splitX, height));

        Gdiplus::LinearGradientBrush leftBg(
            Gdiplus::PointF(0.0f, 0.0f),
            Gdiplus::PointF(static_cast<float>(splitX), static_cast<float>(height)),
            Gdiplus::Color(255, 11, 10, 22),
            Gdiplus::Color(255, 23, 17, 43));
        g.FillRectangle(&leftBg, 0, 0, splitX, height);

        // Ambient soft top/bottom glows
        {
            Gdiplus::GraphicsPath topGlow;
            topGlow.AddEllipse(-60.0f, -70.0f, 220.0f, 220.0f);
            Gdiplus::PathGradientBrush tg(&topGlow);
            tg.SetCenterPoint(Gdiplus::PointF(50.0f, 40.0f));
            tg.SetCenterColor(Gdiplus::Color(32, 139, 92, 246));
            Gdiplus::Color edge(0, 11, 10, 22);
            INT cnt = 1;
            tg.SetSurroundColors(&edge, &cnt);
            g.FillPath(&tg, &topGlow);
        }
        {
            Gdiplus::GraphicsPath botGlow;
            botGlow.AddEllipse(40.0f, 210.0f, 240.0f, 220.0f);
            Gdiplus::PathGradientBrush bg(&botGlow);
            bg.SetCenterPoint(Gdiplus::PointF(160.0f, 320.0f));
            bg.SetCenterColor(Gdiplus::Color(26, 124, 58, 237));
            Gdiplus::Color edge(0, 23, 17, 43);
            INT cnt = 1;
            bg.SetSurroundColors(&edge, &cnt);
            g.FillPath(&bg, &botGlow);
        }

        // Ultra-subtle botanical lily silhouettes
        draw_single_lily(g, 34.0f, 68.0f, 66.0f, timeSec * 0.65f, 0.3f, 44);
        draw_single_lily(g, 186.0f, 306.0f, 74.0f, timeSec * 0.60f, 2.4f, 40);

        // Faint drifting lavender motes
        for (int i = 0; i < 8; ++i) {
            const float seed = static_cast<float>(i);
            const float px = std::fmod(20.0f + seed * 26.0f + std::sin(timeSec * 0.4f + seed) * 12.0f, static_cast<float>(splitX));
            const float py = std::fmod(28.0f + seed * 42.0f + std::cos(timeSec * 0.45f + seed * 1.5f) * 11.0f, static_cast<float>(height));
            const float a = 24.0f + 32.0f * (0.5f + 0.5f * std::sin(timeSec * 1.4f + seed * 2.1f));
            const float r = (i % 3 == 0) ? 1.8f : 1.2f;
            Gdiplus::SolidBrush mote(Gdiplus::Color(static_cast<BYTE>(a), 233, 213, 255));
            g.FillEllipse(&mote, px - r, py - r, r * 2.0f, r * 2.0f);
        }

        // Soft radial halo behind Espeon emblem (centered at x = splitX/2, y = 138)
        const float haloCx = static_cast<float>(splitX) * 0.5f;
        const float haloCy = 138.0f;
        const float haloR = 94.0f;
        Gdiplus::GraphicsPath esHalo;
        esHalo.AddEllipse(haloCx - haloR, haloCy - haloR, haloR * 2.0f, haloR * 2.0f);
        Gdiplus::PathGradientBrush eg(&esHalo);
        eg.SetCenterPoint(Gdiplus::PointF(haloCx, haloCy));
        eg.SetCenterColor(Gdiplus::Color(78, 167, 139, 250));
        Gdiplus::Color haloEdge(0, 124, 58, 237);
        INT hcnt = 1;
        eg.SetSurroundColors(&haloEdge, &hcnt);
        g.FillPath(&eg, &esHalo);

        g.Restore(ls);
    }

    // Right panel (splitX..width): clean dark translucent surface with NO inner card boxes
    {
        Gdiplus::LinearGradientBrush rightBg(
            Gdiplus::PointF(static_cast<float>(splitX), 0.0f),
            Gdiplus::PointF(static_cast<float>(splitX), static_cast<float>(height)),
            Gdiplus::Color(255, 21, 19, 36),
            Gdiplus::Color(255, 17, 15, 30));
        g.FillRectangle(&rightBg, splitX, 0, width - splitX, height);

        // Subtle atmospheric top sheen
        Gdiplus::LinearGradientBrush topSheen(
            Gdiplus::PointF(static_cast<float>(splitX), 0.0f),
            Gdiplus::PointF(static_cast<float>(splitX), 110.0f),
            Gdiplus::Color(14, 196, 181, 253),
            Gdiplus::Color(0, 196, 181, 253));
        g.FillRectangle(&topSheen, splitX, 0, width - splitX, 110);
    }

    // Vertical 1px specular split divider
    Gdiplus::Pen vDiv(Gdiplus::Color(36, 196, 181, 253), 1.0f);
    g.DrawLine(&vDiv, splitX, 0, splitX, height);

    // Single fine horizontal header divider inside right panel
    Gdiplus::Pen hDiv(Gdiplus::Color(24, 255, 255, 255), 1.0f);
    g.DrawLine(&hDiv, splitX + 24, 56, width - 24, 56);

    // Outer specular frame + top gleam
    Gdiplus::Pen outerPen(Gdiplus::Color(52, 196, 181, 253), 1.0f);
    g.DrawRectangle(&outerPen, 0, 0, width - 1, height - 1);
    Gdiplus::Pen topGleam(Gdiplus::Color(64, 255, 255, 255), 1.0f);
    g.DrawLine(&topGleam, 1, 1, width - 2, 1);
}

inline void draw_tracked_centered_text(
    Gdiplus::Graphics& g,
    const std::wstring& text,
    const Gdiplus::Font& font,
    float centerX,
    float topY,
    float trackingPx,
    const Gdiplus::Brush& brush)
{
    if (text.empty()) return;
    const Gdiplus::StringFormat* typoFmt = Gdiplus::StringFormat::GenericTypographic();
    float totalW = 0.0f;
    for (size_t i = 0; i < text.size(); ++i) {
        Gdiplus::RectF box;
        g.MeasureString(&text[i], 1, &font, Gdiplus::PointF(0.0f, 0.0f), typoFmt, &box);
        totalW += box.Width;
        if (i + 1 < text.size()) totalW += trackingPx;
    }

    float curX = centerX - totalW * 0.5f;
    for (size_t i = 0; i < text.size(); ++i) {
        Gdiplus::RectF box;
        g.MeasureString(&text[i], 1, &font, Gdiplus::PointF(0.0f, 0.0f), typoFmt, &box);
        g.DrawString(&text[i], 1, &font, Gdiplus::PointF(curX, topY), typoFmt, &brush);
        curX += box.Width + trackingPx;
    }
}

inline void paint_split_input_shell(
    Gdiplus::Graphics& g,
    float x,
    float y,
    float w,
    float h,
    bool disabled)
{
    Gdiplus::GraphicsPath shell;
    draw_rounded_rect_path(shell, x, y, w, h, 9.0f);
    Gdiplus::SolidBrush fill(disabled ? Gdiplus::Color(220, 14, 13, 27) : Gdiplus::Color(255, 14, 13, 27));
    g.FillPath(&fill, &shell);

    Gdiplus::Pen border(disabled ? Gdiplus::Color(30, 216, 198, 255) : Gdiplus::Color(52, 216, 198, 255), 1.0f);
    g.DrawPath(&border, &shell);

    Gdiplus::Pen gleam(disabled ? Gdiplus::Color(14, 255, 255, 255) : Gdiplus::Color(34, 255, 255, 255), 1.0f);
    g.DrawLine(&gleam, x + 9.0f, y + 0.8f, x + w - 9.0f, y + 0.8f);
}

inline void paint_split_progress_bar(
    Gdiplus::Graphics& g,
    int x,
    int y,
    int w,
    int h,
    int percent)
{
    const float fx = static_cast<float>(x);
    const float fy = static_cast<float>(y);
    const float fw = static_cast<float>(w);
    const float fh = static_cast<float>(h);
    const float r = fh * 0.5f;

    Gdiplus::GraphicsPath track;
    draw_rounded_rect_path(track, fx, fy, fw, fh, r);
    Gdiplus::SolidBrush trackFill(Gdiplus::Color(24, 255, 255, 255));
    g.FillPath(&trackFill, &track);
    Gdiplus::Pen trackBorder(Gdiplus::Color(28, 255, 255, 255), 1.0f);
    g.DrawPath(&trackBorder, &track);

    const int clamped = (percent < 0) ? 0 : ((percent > 100) ? 100 : percent);
    if (clamped > 0) {
        float fillW = (fw * static_cast<float>(clamped)) / 100.0f;
        if (fillW < fh) fillW = fh;
        if (fillW > fw) fillW = fw;

        // Soft violet outer glow behind active fill
        Gdiplus::GraphicsPath glowPath;
        draw_rounded_rect_path(glowPath, fx - 1.5f, fy - 2.0f, fillW + 3.0f, fh + 4.0f, r + 2.0f);
        Gdiplus::SolidBrush glowBrush(Gdiplus::Color(58, 167, 139, 250));
        g.FillPath(&glowBrush, &glowPath);

        Gdiplus::GraphicsPath fillPath;
        draw_rounded_rect_path(fillPath, fx, fy, fillW, fh, r);
        Gdiplus::LinearGradientBrush fillBrush(
            Gdiplus::PointF(fx, fy),
            Gdiplus::PointF(fx + fw, fy),
            Gdiplus::Color(255, 124, 58, 237),
            Gdiplus::Color(255, 233, 213, 255));
        Gdiplus::Color cols[3] = {
            Gdiplus::Color(255, 124, 58, 237),
            Gdiplus::Color(255, 167, 139, 250),
            Gdiplus::Color(255, 233, 213, 255),
        };
        Gdiplus::REAL pos[3] = { 0.0f, 0.55f, 1.0f };
        fillBrush.SetInterpolationColors(cols, pos, 3);
        g.FillPath(&fillBrush, &fillPath);
    }
}

inline void paint_split_button(const DRAWITEMSTRUCT* dis, SplitButtonKind kind) {
    if (!dis) return;
    HDC hdc = dis->hDC;
    RECT rc = dis->rcItem;
    const int w = rc.right - rc.left;
    const int h = rc.bottom - rc.top;

    Gdiplus::Graphics g(hdc);
    g.SetSmoothingMode(Gdiplus::SmoothingModeAntiAlias);
    g.SetTextRenderingHint(Gdiplus::TextRenderingHintClearTypeGridFit);

    const Gdiplus::Color cellCol = (kind == SplitButtonKind::CloseCircle)
        ? Gdiplus::Color(255, 21, 19, 36)
        : Gdiplus::Color(255, 19, 17, 34);
    Gdiplus::SolidBrush cellBg(cellCol);
    g.FillRectangle(&cellBg, 0, 0, w, h);

    const bool disabled = (dis->itemState & ODS_DISABLED) != 0;
    const bool pressed = (dis->itemState & ODS_SELECTED) != 0;

    if (kind == SplitButtonKind::CloseCircle) {
        const float d = 26.0f;
        const float ox = (static_cast<float>(w) - d) * 0.5f;
        const float oy = (static_cast<float>(h) - d) * 0.5f;
        Gdiplus::SolidBrush bg(pressed ? Gdiplus::Color(44, 255, 255, 255) : Gdiplus::Color(22, 255, 255, 255));
        g.FillEllipse(&bg, ox, oy, d, d);
        Gdiplus::Pen ring(Gdiplus::Color(42, 255, 255, 255), 1.0f);
        g.DrawEllipse(&ring, ox, oy, d, d);

        const float cx = static_cast<float>(w) * 0.5f;
        const float cy = static_cast<float>(h) * 0.5f;
        const float arm = 4.2f;
        Gdiplus::Pen xPen(Gdiplus::Color(228, 240, 236, 255), 1.45f);
        xPen.SetStartCap(Gdiplus::LineCapRound);
        xPen.SetEndCap(Gdiplus::LineCapRound);
        g.DrawLine(&xPen, cx - arm, cy - arm, cx + arm, cy + arm);
        g.DrawLine(&xPen, cx + arm, cy - arm, cx - arm, cy + arm);
        return;
    }

    const float radius = (h <= 34) ? 9.0f : 10.0f;
    Gdiplus::GraphicsPath pill;
    draw_rounded_rect_path(pill, 0.5f, 0.5f, static_cast<float>(w) - 1.5f, static_cast<float>(h) - 1.5f, radius);

    if (kind == SplitButtonKind::Primary) {
        if (disabled) {
            Gdiplus::SolidBrush bg(Gdiplus::Color(255, 62, 52, 98));
            g.FillPath(&bg, &pill);
            Gdiplus::Pen rim(Gdiplus::Color(42, 216, 198, 255), 1.0f);
            g.DrawPath(&rim, &pill);
        } else {
            Gdiplus::LinearGradientBrush bg(
                Gdiplus::PointF(0.0f, 0.0f),
                Gdiplus::PointF(static_cast<float>(w), static_cast<float>(h)),
                pressed ? Gdiplus::Color(255, 109, 40, 217) : Gdiplus::Color(255, 139, 92, 246),
                pressed ? Gdiplus::Color(255, 91, 33, 182) : Gdiplus::Color(255, 168, 85, 247));
            g.FillPath(&bg, &pill);
            Gdiplus::Pen rim(Gdiplus::Color(96, 233, 213, 255), 1.0f);
            g.DrawPath(&rim, &pill);
        }
    } else {
        Gdiplus::SolidBrush bg(
            disabled ? Gdiplus::Color(14, 255, 255, 255)
                     : (pressed ? Gdiplus::Color(40, 255, 255, 255) : Gdiplus::Color(22, 255, 255, 255)));
        g.FillPath(&bg, &pill);
        Gdiplus::Pen rim(disabled ? Gdiplus::Color(26, 216, 198, 255) : Gdiplus::Color(50, 216, 198, 255), 1.0f);
        g.DrawPath(&rim, &pill);
        if (!disabled) {
            Gdiplus::Pen gleam(Gdiplus::Color(36, 255, 255, 255), 1.0f);
            g.DrawLine(&gleam, radius, 1.2f, static_cast<float>(w) - radius - 1.0f, 1.2f);
        }
    }

    wchar_t text[128] = {};
    GetWindowTextW(dis->hwndItem, text, 128);
    Gdiplus::FontFamily fam(L"Segoe UI");
    Gdiplus::Font font(
        &fam,
        kind == SplitButtonKind::Primary ? 9.4f : 9.2f,
        kind == SplitButtonKind::Primary ? Gdiplus::FontStyleBold : Gdiplus::FontStyleRegular,
        Gdiplus::UnitPoint);
    Gdiplus::StringFormat fmt;
    fmt.SetAlignment(Gdiplus::StringAlignmentCenter);
    fmt.SetLineAlignment(Gdiplus::StringAlignmentCenter);
    Gdiplus::SolidBrush txtBrush(
        disabled ? Gdiplus::Color(140, 196, 188, 232)
                 : (kind == SplitButtonKind::Primary ? Gdiplus::Color(255, 255, 255, 255) : Gdiplus::Color(255, 240, 236, 255)));
    Gdiplus::RectF layout(0.0f, 0.0f, static_cast<float>(w), static_cast<float>(h));
    g.DrawString(text, -1, &font, layout, &fmt, &txtBrush);
}

inline void paint_split_checkbox(const DRAWITEMSTRUCT* dis, bool checked) {
    if (!dis) return;
    HDC hdc = dis->hDC;
    RECT rc = dis->rcItem;
    const int w = rc.right - rc.left;
    const int h = rc.bottom - rc.top;

    Gdiplus::Graphics g(hdc);
    g.SetSmoothingMode(Gdiplus::SmoothingModeAntiAlias);
    g.SetTextRenderingHint(Gdiplus::TextRenderingHintClearTypeGridFit);

    Gdiplus::SolidBrush cellBg(Gdiplus::Color(255, 19, 17, 34));
    g.FillRectangle(&cellBg, 0, 0, w, h);

    const bool disabled = (dis->itemState & ODS_DISABLED) != 0;
    const float boxSize = 16.0f;
    const float bx = 1.0f;
    const float by = (static_cast<float>(h) - boxSize) * 0.5f;

    Gdiplus::GraphicsPath box;
    draw_rounded_rect_path(box, bx, by, boxSize, boxSize, 4.5f);

    if (checked) {
        Gdiplus::LinearGradientBrush fill(
            Gdiplus::PointF(bx, by),
            Gdiplus::PointF(bx + boxSize, by + boxSize),
            disabled ? Gdiplus::Color(170, 96, 70, 160) : Gdiplus::Color(255, 139, 92, 246),
            disabled ? Gdiplus::Color(170, 120, 94, 180) : Gdiplus::Color(255, 167, 139, 250));
        g.FillPath(&fill, &box);
        Gdiplus::Pen rim(disabled ? Gdiplus::Color(70, 233, 213, 255) : Gdiplus::Color(120, 233, 213, 255), 1.0f);
        g.DrawPath(&rim, &box);

        Gdiplus::Pen tick(disabled ? Gdiplus::Color(175, 255, 255, 255) : Gdiplus::Color(255, 255, 255, 255), 1.9f);
        tick.SetStartCap(Gdiplus::LineCapRound);
        tick.SetEndCap(Gdiplus::LineCapRound);
        tick.SetLineJoin(Gdiplus::LineJoinRound);
        g.DrawLine(&tick, bx + 4.0f, by + 8.3f, bx + 6.9f, by + 11.2f);
        g.DrawLine(&tick, bx + 6.9f, by + 11.2f, bx + 12.1f, by + 5.3f);
    } else {
        Gdiplus::SolidBrush fill(disabled ? Gdiplus::Color(12, 255, 255, 255) : Gdiplus::Color(22, 255, 255, 255));
        g.FillPath(&fill, &box);
        Gdiplus::Pen rim(disabled ? Gdiplus::Color(36, 216, 198, 255) : Gdiplus::Color(66, 216, 198, 255), 1.0f);
        g.DrawPath(&rim, &box);
    }

    wchar_t text[128] = {};
    GetWindowTextW(dis->hwndItem, text, 128);
    Gdiplus::FontFamily fam(L"Segoe UI");
    Gdiplus::Font font(&fam, 9.3f, Gdiplus::FontStyleRegular, Gdiplus::UnitPoint);
    Gdiplus::StringFormat fmt;
    fmt.SetAlignment(Gdiplus::StringAlignmentNear);
    fmt.SetLineAlignment(Gdiplus::StringAlignmentCenter);
    fmt.SetTrimming(Gdiplus::StringTrimmingEllipsisCharacter);
    Gdiplus::SolidBrush txtBrush(disabled ? Gdiplus::Color(135, 196, 188, 232) : Gdiplus::Color(255, 233, 228, 255));
    Gdiplus::RectF layout(26.0f, 0.0f, static_cast<float>(w - 26), static_cast<float>(h));
    g.DrawString(text, -1, &font, layout, &fmt, &txtBrush);
}

}  // namespace aether_art
