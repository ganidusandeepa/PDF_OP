package com.pdfop.app;

import android.content.Context;
import android.util.AttributeSet;
import android.widget.FrameLayout;

/**
 * FrameLayout backed by a {@link LiquidGlassDrawable}. Use over a blurred
 * backdrop for a frosted liquid-glass card.
 */
public class LiquidGlassView extends FrameLayout {
    public LiquidGlassView(Context context) {
        this(context, null);
    }

    public LiquidGlassView(Context context, AttributeSet attrs) {
        this(context, attrs, 0);
    }

    public LiquidGlassView(Context context, AttributeSet attrs, int defStyleAttr) {
        super(context, attrs, defStyleAttr);
        setBackground(new LiquidGlassDrawable(context));
        setClipToOutline(true);
        setElevation(18f * getResources().getDisplayMetrics().density);
    }
}
