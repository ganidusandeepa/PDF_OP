package com.pdfop.app;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.LinearGradient;
import android.graphics.Outline;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.RadialGradient;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.drawable.Drawable;

/**
 * Frosted "liquid glass" surface: translucent tinted fill, top-left specular
 * highlight, diagonal sheen, brand-tinted bottom caustic and a bright rim light.
 * Intended to sit over a blurred backdrop so the background shows through.
 */
public class LiquidGlassDrawable extends Drawable {
    private final Paint fillPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.DITHER_FLAG);
    private final Paint specularPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.DITHER_FLAG);
    private final Paint sheenPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.DITHER_FLAG);
    private final Paint causticPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.DITHER_FLAG);
    private final Paint bottomGlowPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.DITHER_FLAG);
    private final Paint rimPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint innerRimPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF rect = new RectF();
    private final RectF rimRect = new RectF();
    private final Path clipPath = new Path();

    private final float cornerRadius;
    private final float strokeWidth;
    private final int glassStrong;
    private final int glass;
    private final int glassStroke;
    private final int brand;
    private final boolean dark;
    private int shaderWidth = -1;
    private int shaderHeight = -1;
    private int drawAlpha = 255;

    public LiquidGlassDrawable(Context context) {
        float density = context.getResources().getDisplayMetrics().density;
        cornerRadius = 32f * density;
        strokeWidth = 1.4f * density;
        glassStrong = Themes.color(context, R.attr.pdfGlassStrong);
        glass = Themes.color(context, R.attr.pdfGlass);
        glassStroke = Themes.color(context, R.attr.pdfGlassStroke);
        brand = Themes.color(context, R.attr.pdfBrand);
        int surface = Themes.color(context, R.attr.pdfSurface);
        dark = luminance(surface) < 0.45f;

        fillPaint.setStyle(Paint.Style.FILL);
        specularPaint.setStyle(Paint.Style.FILL);
        sheenPaint.setStyle(Paint.Style.FILL);
        causticPaint.setStyle(Paint.Style.FILL);
        bottomGlowPaint.setStyle(Paint.Style.FILL);
        rimPaint.setStyle(Paint.Style.STROKE);
        rimPaint.setStrokeWidth(strokeWidth);
        innerRimPaint.setStyle(Paint.Style.STROKE);
        innerRimPaint.setStrokeWidth(strokeWidth * 0.85f);
    }

    @Override
    protected void onBoundsChange(Rect bounds) {
        super.onBoundsChange(bounds);
        shaderWidth = -1;
        shaderHeight = -1;
    }

    private void ensureShaders(int w, int h) {
        if (w <= 0 || h <= 0) return;
        if (w == shaderWidth && h == shaderHeight) return;
        shaderWidth = w;
        shaderHeight = h;

        // Base glass tint: slightly stronger at the top, calmer toward the bottom.
        fillPaint.setShader(new LinearGradient(0f, 0f, w, h,
                new int[]{
                        scaleAlpha(glassStrong, 0.86f),
                        scaleAlpha(glassStrong, 0.68f),
                        scaleAlpha(glass, 0.82f)
                },
                new float[]{0f, 0.42f, 1f}, Shader.TileMode.CLAMP));

        // Broad white specular bloom coming from the top-left corner.
        specularPaint.setShader(new RadialGradient(w * 0.14f, h * 0.02f,
                Math.max(w * 0.95f, h * 0.7f),
                new int[]{withAlpha(Color.WHITE, dark ? 70 : 150),
                        withAlpha(Color.WHITE, 0)},
                new float[]{0f, 1f}, Shader.TileMode.CLAMP));

        // Diagonal light sweep across the pane.
        sheenPaint.setShader(new LinearGradient(0f, 0f, w, h,
                new int[]{withAlpha(Color.WHITE, dark ? 26 : 46),
                        withAlpha(Color.WHITE, dark ? 6 : 10),
                        withAlpha(Color.WHITE, dark ? 18 : 32),
                        withAlpha(Color.WHITE, 0)},
                new float[]{0f, 0.34f, 0.5f, 0.74f}, Shader.TileMode.CLAMP));

        // Warm brand caustic pooling in the bottom-right corner.
        causticPaint.setShader(new RadialGradient(w * 0.94f, h * 0.98f,
                Math.max(w, h) * 0.8f,
                new int[]{withAlpha(brand, dark ? 72 : 40),
                        withAlpha(brand, 0)},
                new float[]{0f, 1f}, Shader.TileMode.CLAMP));

        // Subtle light bounce along the bottom edge.
        bottomGlowPaint.setShader(new LinearGradient(0f, h * 0.66f, 0f, h,
                new int[]{withAlpha(Color.WHITE, 0),
                        withAlpha(Color.WHITE, dark ? 24 : 44)},
                new float[]{0f, 1f}, Shader.TileMode.CLAMP));

        // Bright rim light wrapping the pane, brand-tinted on the far edge.
        rimPaint.setShader(new LinearGradient(0f, 0f, w, h,
                new int[]{withAlpha(Color.WHITE, dark ? 120 : 235),
                        glassStroke,
                        withAlpha(brand, dark ? 100 : 68),
                        withAlpha(Color.WHITE, dark ? 76 : 165)},
                new float[]{0f, 0.36f, 0.72f, 1f}, Shader.TileMode.CLAMP));

        // Inner top highlight gives the pane thickness.
        innerRimPaint.setShader(new LinearGradient(0f, 0f, 0f, h * 0.58f,
                new int[]{withAlpha(Color.WHITE, dark ? 52 : 120),
                        withAlpha(Color.WHITE, 0)},
                new float[]{0f, 1f}, Shader.TileMode.CLAMP));
    }

    @Override
    public void draw(Canvas canvas) {
        Rect bounds = getBounds();
        if (bounds.isEmpty()) return;
        rect.set(bounds);
        int w = bounds.width();
        int h = bounds.height();
        ensureShaders(w, h);

        int save = canvas.save();
        if (drawAlpha < 255) {
            canvas.saveLayerAlpha(rect, drawAlpha);
        }
        clipPath.reset();
        clipPath.addRoundRect(rect, cornerRadius, cornerRadius, Path.Direction.CW);
        canvas.clipPath(clipPath);
        canvas.drawRect(rect, fillPaint);
        canvas.drawRect(rect, causticPaint);
        canvas.drawRect(rect, specularPaint);
        canvas.drawRect(rect, sheenPaint);
        canvas.drawRect(rect, bottomGlowPaint);
        canvas.restoreToCount(save);

        float inset = strokeWidth * 0.5f;
        rimRect.set(rect.left + inset, rect.top + inset,
                rect.right - inset, rect.bottom - inset);
        float rimRadius = Math.max(0f, cornerRadius - inset);
        canvas.drawRoundRect(rimRect, rimRadius, rimRadius, rimPaint);

        rimRect.inset(strokeWidth * 1.1f, strokeWidth * 1.1f);
        float innerRadius = Math.max(0f, cornerRadius - inset - strokeWidth * 1.1f);
        canvas.drawRoundRect(rimRect, innerRadius, innerRadius, innerRimPaint);
    }

    @Override
    public void getOutline(Outline outline) {
        Rect bounds = getBounds();
        if (bounds.isEmpty()) {
            outline.setEmpty();
            return;
        }
        outline.setRoundRect(bounds, cornerRadius);
    }

    @Override
    public void setAlpha(int alpha) {
        int clamped = Math.max(0, Math.min(255, alpha));
        if (clamped != drawAlpha) {
            drawAlpha = clamped;
            invalidateSelf();
        }
    }

    @Override
    public int getAlpha() {
        return drawAlpha;
    }

    @Override
    public void setColorFilter(ColorFilter colorFilter) {
        // Glass layers derive their colors from the active theme.
    }

    @Override
    public int getOpacity() {
        return PixelFormat.TRANSLUCENT;
    }

    private static int withAlpha(int color, int alpha) {
        return (color & 0x00FFFFFF) | (Math.max(0, Math.min(255, alpha)) << 24);
    }

    private static int scaleAlpha(int color, float factor) {
        return withAlpha(color, Math.round(Color.alpha(color) * factor));
    }

    private static float luminance(int color) {
        return (0.2126f * Color.red(color)
                + 0.7152f * Color.green(color)
                + 0.0722f * Color.blue(color)) / 255f;
    }
}
