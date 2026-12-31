package com.pdfop.app;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.SweepGradient;
import android.os.SystemClock;
import android.util.AttributeSet;
import android.view.animation.DecelerateInterpolator;
import android.widget.ProgressBar;

/**
 * Circular download/update progress ring. Indeterminate mode spins an
 * animated arc; determinate mode fills the ring with a smooth sweep.
 */
public class RoundProgressBar extends ProgressBar {
    private final Paint trackPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint glowPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint arcPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint fillPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF ring = new RectF();
    private final int brand;
    private final int trackColor;
    private final int highlight;
    private boolean spinning;
    private long spinStart;
    private float shownPercent;
    private float targetPercent;
    private int gradientKey = -1;
    private ValueAnimator progressAnimator;

    public RoundProgressBar(Context context) {
        this(context, null);
    }

    public RoundProgressBar(Context context, AttributeSet attrs) {
        this(context, attrs, 0);
    }

    public RoundProgressBar(Context context, AttributeSet attrs, int defStyleAttr) {
        super(context, attrs, defStyleAttr);
        brand = Themes.color(context, R.attr.pdfBrand);
        trackColor = Themes.color(context, R.attr.pdfSurfaceVariant);
        highlight = blend(brand, Color.WHITE, 0.48f);
        trackPaint.setStyle(Paint.Style.STROKE);
        trackPaint.setStrokeCap(Paint.Cap.ROUND);
        trackPaint.setColor(withAlpha(trackColor, 150));
        glowPaint.setStyle(Paint.Style.STROKE);
        glowPaint.setStrokeCap(Paint.Cap.ROUND);
        glowPaint.setColor(withAlpha(brand, 70));
        arcPaint.setStyle(Paint.Style.STROKE);
        arcPaint.setStrokeCap(Paint.Cap.ROUND);
        arcPaint.setColor(brand);
        fillPaint.setStyle(Paint.Style.FILL);
        fillPaint.setColor(withAlpha(brand, 18));
        setWillNotDraw(false);
    }

    @Override
    public void setIndeterminate(boolean indeterminate) {
        super.setIndeterminate(indeterminate);
        spinning = indeterminate;
        if (indeterminate) spinStart = SystemClock.uptimeMillis();
        invalidate();
    }

    @Override
    public void setProgress(int progress) {
        setProgress(progress, false);
    }

    @Override
    public void setProgress(int progress, boolean animate) {
        super.setProgress(progress, false);
        targetPercent = Math.max(0f, Math.min(100f, progress));
        if (progressAnimator != null) {
            progressAnimator.cancel();
            progressAnimator = null;
        }
        if (animate && isAttachedToWindow()) {
            progressAnimator = ValueAnimator.ofFloat(shownPercent, targetPercent);
            progressAnimator.setDuration(320);
            progressAnimator.setInterpolator(new DecelerateInterpolator());
            progressAnimator.addUpdateListener(a -> {
                shownPercent = (float) a.getAnimatedValue();
                invalidate();
            });
            progressAnimator.start();
        } else {
            shownPercent = targetPercent;
            invalidate();
        }
    }

    @Override
    protected void onDetachedFromWindow() {
        if (progressAnimator != null) {
            progressAnimator.cancel();
            progressAnimator = null;
        }
        super.onDetachedFromWindow();
    }

    @Override
    protected synchronized void onDraw(Canvas canvas) {
        int w = getWidth();
        int h = getHeight();
        if (w <= 0 || h <= 0) return;
        float size = Math.min(w, h);
        float stroke = Math.max(dp(4f), size * 0.078f);
        float inset = stroke * 0.5f + dp(3f);
        ring.set((w - size) * 0.5f + inset, (h - size) * 0.5f + inset,
                (w + size) * 0.5f - inset, (h + size) * 0.5f - inset);
        if (ring.isEmpty()) return;
        float cx = ring.centerX();
        float cy = ring.centerY();
        float radius = ring.width() * 0.5f;

        trackPaint.setStrokeWidth(stroke);
        glowPaint.setStrokeWidth(stroke * 2.25f);
        arcPaint.setStrokeWidth(stroke);

        int key = w * 1009 + h;
        if (gradientKey != key) {
            gradientKey = key;
            arcPaint.setShader(new SweepGradient(cx, cy,
                    new int[]{brand, highlight, brand},
                    new float[]{0f, 0.53f, 1f}));
        }

        float innerRadius = radius - stroke * 1.15f;
        if (innerRadius > 0f) {
            fillPaint.setColor(withAlpha(brand, spinning ? 14 : 22));
            canvas.drawCircle(cx, cy, innerRadius, fillPaint);
        }
        canvas.drawCircle(cx, cy, radius, trackPaint);

        float now = SystemClock.uptimeMillis();
        if (spinning) {
            float t = (now - spinStart) / 1000f;
            float angle = (t * 270f) % 360f;
            float sweep = 92f + 28f * (float) Math.sin(t * 2.6f);
            glowPaint.setAlpha((int) (52 + 38 * (0.5f + 0.5f * Math.sin(t * 3.1f))));
            int save = canvas.save();
            canvas.rotate(angle, cx, cy);
            canvas.drawArc(ring, -90f, sweep, false, glowPaint);
            canvas.drawArc(ring, -90f, sweep, false, arcPaint);
            arcPaint.setAlpha(90);
            canvas.drawArc(ring, -90f - 22f, 18f, false, arcPaint);
            arcPaint.setAlpha(255);
            canvas.restoreToCount(save);
            postInvalidateOnAnimation();
            return;
        }

        float sweep = 360f * shownPercent / 100f;
        if (sweep <= 0f) return;
        boolean complete = sweep >= 359.9f;
        float pulse = 0.5f + 0.5f * (float) Math.sin(now / 260f);
        glowPaint.setAlpha(complete ? 58 : (int) (38 + 32 * pulse));
        if (complete) {
            canvas.drawCircle(cx, cy, radius, glowPaint);
            canvas.drawCircle(cx, cy, radius, arcPaint);
        } else {
            canvas.drawArc(ring, -90f, sweep, false, glowPaint);
            canvas.drawArc(ring, -90f, sweep, false, arcPaint);
            postInvalidateOnAnimation();
        }
    }

    private static int blend(int from, int to, float amount) {
        int r = Math.round(Color.red(from) + (Color.red(to) - Color.red(from)) * amount);
        int g = Math.round(Color.green(from) + (Color.green(to) - Color.green(from)) * amount);
        int b = Math.round(Color.blue(from) + (Color.blue(to) - Color.blue(from)) * amount);
        return Color.rgb(r, g, b);
    }

    private static int withAlpha(int color, int alpha) {
        return (color & 0x00FFFFFF) | (alpha << 24);
    }

    private float dp(float value) {
        return value * getResources().getDisplayMetrics().density;
    }
}
