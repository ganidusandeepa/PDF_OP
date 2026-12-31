package com.pdfop.app;

import android.content.Context;
import android.content.res.TypedArray;
import android.util.AttributeSet;
import android.view.MotionEvent;
import android.widget.FrameLayout;

/**
 * FrameLayout backed by an interactive {@link LiquidGlassDrawable}. Tracks
 * pointer movement across the whole surface (including child views) so the
 * glass hotspot and press glow follow touches without consuming events.
 */
public class LiquidGlassView extends FrameLayout {
    private LiquidGlassDrawable drawable;
    private GlassUI.TouchListener touchListener;
    private boolean interactive = true;

    public LiquidGlassView(Context context) {
        this(context, null);
    }

    public LiquidGlassView(Context context, AttributeSet attrs) {
        this(context, attrs, 0);
    }

    public LiquidGlassView(Context context, AttributeSet attrs, int defStyleAttr) {
        super(context, attrs, defStyleAttr);
        int style = LiquidGlassDrawable.STYLE_CARD;
        float radius = -1f;
        float elevation = -1f;
        boolean blur = true;
        if (attrs != null) {
            TypedArray a = context.obtainStyledAttributes(attrs, R.styleable.LiquidGlassView,
                    defStyleAttr, 0);
            try {
                style = a.getInt(R.styleable.LiquidGlassView_glassStyle, style);
                radius = a.getDimension(R.styleable.LiquidGlassView_glassRadius, -1f);
                elevation = a.getDimension(R.styleable.LiquidGlassView_glassElevation, -1f);
                blur = a.getBoolean(R.styleable.LiquidGlassView_glassBlur, true);
                interactive = a.getBoolean(R.styleable.LiquidGlassView_glassInteractive, true);
            } finally {
                a.recycle();
            }
        }
        drawable = new LiquidGlassDrawable(context, style, radius < 0f ? -1f : radius / getDensity(context));
        drawable.setBlurEnabled(blur);
        setBackground(drawable);
        setClipToOutline(true);
        setTag(R.id.glass_drawable_key, drawable);
        // Elevation shadows bleed through translucent glass on software
        // renderers; the rim/specular layers provide depth instead.
        setElevation(0f);
        GlassUI.bindLifecycle(this, drawable);
        touchListener = new GlassUI.TouchListener(this, drawable);
    }

    private static float getDensity(Context context) {
        return context.getResources().getDisplayMetrics().density;
    }

    public LiquidGlassDrawable getGlassDrawable() {
        return drawable;
    }

    public void setGlassSelected(boolean selected) {
        if (drawable != null) drawable.setSelectedGlass(selected);
    }

    public void setGlassBackdrop(GlassBackdrop.Capture capture) {
        if (drawable != null) drawable.setBackdrop(capture);
    }

    public void setGlassInteractive(boolean enabled) {
        interactive = enabled;
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent ev) {
        if (interactive && touchListener != null && isEnabled()) {
            try {
                touchListener.onTouch(this, ev);
            } catch (Throwable ignored) {
            }
        }
        return super.dispatchTouchEvent(ev);
    }
}
