package com.pdfop.app;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.LinearGradient;
import android.graphics.Matrix;
import android.graphics.Outline;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.RadialGradient;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.drawable.Drawable;
import android.view.View;

import java.lang.ref.WeakReference;

/**
 * Frosted "liquid glass" surface: samples a blurred backdrop, overlays a
 * translucent tinted fill, top-left specular bloom, animated diagonal sheen,
 * brand-tinted bottom caustic and a bright rim light. Touch feedback adds a
 * pointer-following specular hotspot, press glow, a lens ring and a release
 * ripple so every glass surface feels physically reactive.
 */
public class LiquidGlassDrawable extends Drawable {
    public static final int STYLE_CARD = 0;
    public static final int STYLE_BAR = 1;
    public static final int STYLE_PILL = 2;
    public static final int STYLE_BUTTON = 3;
    public static final int STYLE_ICON = 4;
    public static final int STYLE_ROW = 5;
    public static final int STYLE_SHEET = 6;
    public static final int STYLE_SEARCH = 7;
    public static final int STYLE_TILE = 8;
    public static final int STYLE_FAB = 9;
    public static final int STYLE_NAV = 10;
    public static final int STYLE_CIRCLE = 11;
    public static final int STYLE_PAGE = 12;
    public static final int STYLE_PROGRESS = 13;
    public static final int STYLE_DIALOG = 14;
    public static final int STYLE_INPUT = 15;
    public static final int STYLE_SELECTED = 16;
    public static final int STYLE_DANGER = 17;
    public static final int STYLE_SWATCH = 18;
    public static final int STYLE_TOOL = 19;

    private final Paint fillPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.DITHER_FLAG);
    private final Paint backdropPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
    private final Paint specularPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.DITHER_FLAG);
    private final Paint sheenPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.DITHER_FLAG);
    private final Paint causticPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.DITHER_FLAG);
    private final Paint bottomGlowPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.DITHER_FLAG);
    private final Paint selectedPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.DITHER_FLAG);
    private final Paint hotspotPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.DITHER_FLAG);
    private final Paint hotspotCorePaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.DITHER_FLAG);
    private final Paint pointerRingPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint releasePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint rimPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint innerRimPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint edgeGlowPaint = new Paint(Paint.ANTI_ALIAS_FLAG);

    private final RectF rect = new RectF();
    private final RectF rimRect = new RectF();
    private final Rect srcRect = new Rect();
    private final RectF dstRect = new RectF();
    private final Path clipPath = new Path();
    private final Path rimPath = new Path();
    private final float[] radii = new float[8];
    private final float[] rimRadii = new float[8];
    private final int[] hostLoc = new int[2];
    private final Matrix shaderMatrix = new Matrix();

    private final float density;
    private final int style;
    private final float cornerRadius;
    private final float strokeWidth;
    private final float fillFactor;
    private final float pressScale;
    private final boolean topOnlyCorners;
    private final boolean circle;
    private final boolean ambient;
    private final boolean brandFill;
    private final boolean selectedTint;
    private final boolean selectionOnly;
    private final boolean tileTint;
    private final boolean danger;
    private final int glassStrong;
    private final int glass;
    private final int glassStroke;
    private final int brand;
    private final int brandDark;
    private final int brandSoft;
    private final int dangerColor;
    private final int onBrand;
    private final boolean dark;

    private WeakReference<View> hostRef;
    private GlassBackdrop.Capture explicitBackdrop;
    private boolean blurEnabled = true;
    private boolean selected;
    private int shaderWidth = -1;
    private int shaderHeight = -1;
    private int drawAlpha = 255;

    // Static surface cache: gradients, backdrop sampling and rim strokes are
    // rasterised once per size/state so scrolling and list recycling only pay
    // for a single bitmap blit per glass surface.
    private final Paint cachePaint = new Paint();
    private Bitmap cacheBitmap;
    private Canvas cacheCanvas;
    private boolean cacheDirty = true;
    private float cachePhase = Float.NaN;
    private boolean cacheSelected;
    private GlassBackdrop.Capture cacheBackdrop;
    private long cacheBackdropTime = -1L;
    private float cacheHostX = Float.NaN;
    private float cacheHostY = Float.NaN;
    private int cacheW = -1;
    private int cacheH = -1;

    // Interactive state.
    private float pressProgress;
    private float hotspotX = -1f;
    private float hotspotY = -1f;
    private boolean hotspotVisible;
    private float ringProgress = 1f;
    private float ringX;
    private float ringY;
    private boolean ringActive;
    private float phase;
    private float lastShaderPhase = Float.NaN;

    public LiquidGlassDrawable(Context context) {
        this(context, STYLE_CARD, -1f);
    }

    public LiquidGlassDrawable(Context context, int style) {
        this(context, style, -1f);
    }

    public LiquidGlassDrawable(Context context, int style, float radiusDpOverride) {
        this.style = style;
        density = context.getResources().getDisplayMetrics().density;
        strokeWidth = 1.4f * density;
        glassStrong = Themes.color(context, R.attr.pdfGlassStrong);
        glass = Themes.color(context, R.attr.pdfGlass);
        glassStroke = Themes.color(context, R.attr.pdfGlassStroke);
        brand = Themes.color(context, R.attr.pdfBrand);
        brandDark = Themes.color(context, R.attr.pdfBrandDark);
        brandSoft = Themes.color(context, R.attr.pdfBrandSoft);
        dangerColor = Themes.color(context, R.attr.pdfDanger);
        onBrand = Themes.color(context, com.google.android.material.R.attr.colorOnPrimary);
        int surface = Themes.color(context, R.attr.pdfSurface);
        dark = luminance(surface) < 0.45f;

        float defaultRadius = defaultRadiusDp(style);
        cornerRadius = (radiusDpOverride >= 0f ? radiusDpOverride : defaultRadius) * density;
        topOnlyCorners = style == STYLE_SHEET;
        circle = style == STYLE_CIRCLE || style == STYLE_PILL || style == STYLE_FAB
                || style == STYLE_SWATCH || (radiusDpOverride < 0f && defaultRadius < 0f);
        ambient = style == STYLE_BAR || style == STYLE_NAV || style == STYLE_SHEET
                || style == STYLE_SEARCH || style == STYLE_FAB || style == STYLE_DIALOG
                || style == STYLE_PROGRESS;
        brandFill = style == STYLE_FAB;
        selectedTint = style == STYLE_SELECTED;
        selectionOnly = style == STYLE_TOOL;
        tileTint = style == STYLE_TILE;
        danger = style == STYLE_DANGER;
        fillFactor = fillFactorFor(style);
        pressScale = pressScaleFor(style);

        fillPaint.setStyle(Paint.Style.FILL);
        backdropPaint.setAlpha(255);
        specularPaint.setStyle(Paint.Style.FILL);
        sheenPaint.setStyle(Paint.Style.FILL);
        causticPaint.setStyle(Paint.Style.FILL);
        bottomGlowPaint.setStyle(Paint.Style.FILL);
        selectedPaint.setStyle(Paint.Style.FILL);
        hotspotPaint.setStyle(Paint.Style.FILL);
        hotspotCorePaint.setStyle(Paint.Style.FILL);
        pointerRingPaint.setStyle(Paint.Style.STROKE);
        releasePaint.setStyle(Paint.Style.STROKE);
        rimPaint.setStyle(Paint.Style.STROKE);
        rimPaint.setStrokeWidth(strokeWidth);
        innerRimPaint.setStyle(Paint.Style.STROKE);
        innerRimPaint.setStrokeWidth(strokeWidth * 0.85f);
        edgeGlowPaint.setStyle(Paint.Style.STROKE);
        edgeGlowPaint.setStrokeWidth(strokeWidth * 1.6f);
    }

    private static float defaultRadiusDp(int style) {
        switch (style) {
            case STYLE_CARD:
                return 26f;
            case STYLE_BAR:
                return 28f;
            case STYLE_PILL:
                return -1f;
            case STYLE_BUTTON:
                return 16f;
            case STYLE_ICON:
                return 16f;
            case STYLE_ROW:
                return 18f;
            case STYLE_SHEET:
                return 32f;
            case STYLE_SEARCH:
                return 20f;
            case STYLE_TILE:
                return 18f;
            case STYLE_FAB:
                return -1f;
            case STYLE_NAV:
                return 28f;
            case STYLE_CIRCLE:
                return -1f;
            case STYLE_PAGE:
                return 16f;
            case STYLE_PROGRESS:
                return 28f;
            case STYLE_DIALOG:
                return 32f;
            case STYLE_INPUT:
                return 20f;
            case STYLE_SELECTED:
                return -1f;
            case STYLE_DANGER:
                return 14f;
            case STYLE_SWATCH:
                return -1f;
            case STYLE_TOOL:
                return 16f;
            default:
                return 26f;
        }
    }

    private static float fillFactorFor(int style) {
        switch (style) {
            case STYLE_ROW:
                return 0.5f;
            case STYLE_PAGE:
                return 0.85f;
            case STYLE_DANGER:
                return 0.4f;
            default:
                return 1f;
        }
    }

    public static float pressScaleFor(int style) {
        switch (style) {
            case STYLE_CARD:
                return 0.982f;
            case STYLE_BAR:
            case STYLE_SHEET:
            case STYLE_SEARCH:
            case STYLE_NAV:
            case STYLE_PROGRESS:
            case STYLE_DIALOG:
            case STYLE_INPUT:
                return 1f;
            case STYLE_PILL:
            case STYLE_BUTTON:
            case STYLE_PAGE:
            case STYLE_SELECTED:
            case STYLE_DANGER:
                return 0.955f;
            case STYLE_ROW:
                return 0.988f;
            case STYLE_TILE:
            case STYLE_FAB:
                return 0.94f;
            case STYLE_ICON:
            case STYLE_CIRCLE:
            case STYLE_SWATCH:
                return 0.9f;
            case STYLE_TOOL:
                return 0.94f;
            default:
                return 0.97f;
        }
    }

    public int getStyle() {
        return style;
    }

    public float getPressScale() {
        return pressScale;
    }

    public boolean isAmbient() {
        return ambient;
    }

    /** True when this surface samples the live window backdrop (not an explicit snapshot). */
    public boolean usesLiveBackdrop() {
        return blurEnabled && ambient && explicitBackdrop == null;
    }

    public void setHostView(View view) {
        hostRef = view == null ? null : new WeakReference<>(view);
    }

    public void setBackdrop(GlassBackdrop.Capture capture) {
        explicitBackdrop = capture;
        cacheDirty = true;
        invalidateSelf();
    }

    public void setBlurEnabled(boolean enabled) {
        if (blurEnabled != enabled) {
            blurEnabled = enabled;
            cacheDirty = true;
            invalidateSelf();
        }
    }

    public void setSelectedGlass(boolean value) {
        if (selected != value) {
            selected = value;
            cacheDirty = true;
            invalidateSelf();
        }
    }

    public boolean isSelectedGlass() {
        return selected;
    }

    public void setHotspot(float x, float y) {
        hotspotX = x;
        hotspotY = y;
        hotspotVisible = true;
    }

    public void setPressProgress(float progress) {
        float clamped = Math.max(0f, Math.min(1f, progress));
        if (clamped != pressProgress) {
            pressProgress = clamped;
            if (clamped <= 0f) hotspotVisible = false;
            invalidateSelf();
        }
    }

    public void startRelease() {
        ringActive = true;
        ringProgress = 0f;
        ringX = hotspotX;
        ringY = hotspotY;
        invalidateSelf();
    }

    public void setRingProgress(float progress) {
        float clamped = Math.max(0f, Math.min(1f, progress));
        ringProgress = clamped;
        if (clamped >= 1f) ringActive = false;
        invalidateSelf();
    }

    public void setPhase(float value) {
        if (value != phase) {
            phase = value;
            invalidateSelf();
        }
    }

    boolean isHostAttached() {
        View host = hostRef == null ? null : hostRef.get();
        return host != null && host.isAttachedToWindow();
    }

    boolean isHostShown() {
        View host = hostRef == null ? null : hostRef.get();
        return host != null && host.isAttachedToWindow() && host.isShown()
                && host.getWindowVisibility() == View.VISIBLE;
    }

    @Override
    protected void onBoundsChange(Rect bounds) {
        super.onBoundsChange(bounds);
        shaderWidth = -1;
        shaderHeight = -1;
        cacheDirty = true;
    }

    private void ensureShaders(int w, int h) {
        if (w <= 0 || h <= 0) return;
        if (w == shaderWidth && h == shaderHeight) return;
        shaderWidth = w;
        shaderHeight = h;
        lastShaderPhase = Float.NaN;

        if (brandFill) {
            fillPaint.setShader(new LinearGradient(0f, 0f, w, h,
                    new int[]{
                            withAlpha(mix(brand, Color.WHITE, 0.16f), 242),
                            withAlpha(brand, 236),
                            withAlpha(brandDark, 232)
                    },
                    new float[]{0f, 0.48f, 1f}, Shader.TileMode.CLAMP));
        } else if (selectedTint) {
            fillPaint.setShader(new LinearGradient(0f, 0f, w, h,
                    new int[]{
                            withAlpha(scaleAlpha(brandSoft, 1f), 238),
                            withAlpha(glassStrong, 205),
                            withAlpha(glass, 190)
                    },
                    new float[]{0f, 0.55f, 1f}, Shader.TileMode.CLAMP));
        } else if (tileTint) {
            fillPaint.setShader(new LinearGradient(0f, 0f, w, h,
                    new int[]{
                            withAlpha(brandSoft, 215),
                            withAlpha(glassStrong, 185)
                    },
                    new float[]{0f, 1f}, Shader.TileMode.CLAMP));
        } else if (danger) {
            fillPaint.setShader(new LinearGradient(0f, 0f, w, h,
                    new int[]{
                            withAlpha(glassStrong, 150),
                            withAlpha(glass, 110)
                    },
                    new float[]{0f, 1f}, Shader.TileMode.CLAMP));
        } else {
            // Base glass tint: slightly stronger at the top, calmer toward the bottom.
            fillPaint.setShader(new LinearGradient(0f, 0f, w, h,
                    new int[]{
                            scaleAlpha(glassStrong, 0.84f * fillFactor),
                            scaleAlpha(glassStrong, 0.66f * fillFactor),
                            scaleAlpha(glass, 0.80f * fillFactor)
                    },
                    new float[]{0f, 0.42f, 1f}, Shader.TileMode.CLAMP));
        }

        // Broad white specular bloom coming from the top-left corner.
        specularPaint.setShader(new RadialGradient(w * 0.14f, h * 0.02f,
                Math.max(w * 0.95f, h * 0.7f),
                new int[]{withAlpha(Color.WHITE, brandFill ? 120 : (dark ? 72 : 150)),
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
                new int[]{withAlpha(danger ? dangerColor : (brandFill ? Color.WHITE : brand),
                        brandFill ? 46 : (danger ? (dark ? 80 : 52) : (dark ? 72 : 40))),
                        withAlpha(danger ? dangerColor : brand, 0)},
                new float[]{0f, 1f}, Shader.TileMode.CLAMP));

        // Subtle light bounce along the bottom edge.
        bottomGlowPaint.setShader(new LinearGradient(0f, h * 0.66f, 0f, h,
                new int[]{withAlpha(Color.WHITE, 0),
                        withAlpha(Color.WHITE, dark ? 24 : 44)},
                new float[]{0f, 1f}, Shader.TileMode.CLAMP));

        // Bright rim light wrapping the pane, brand-tinted on the far edge.
        int rimBrand = danger ? dangerColor : brand;
        rimPaint.setShader(new LinearGradient(0f, 0f, w, h,
                new int[]{withAlpha(Color.WHITE, dark ? 120 : 235),
                        glassStroke,
                        withAlpha(rimBrand, dark ? 110 : 78),
                        withAlpha(Color.WHITE, dark ? 76 : 165)},
                new float[]{0f, 0.36f, 0.72f, 1f}, Shader.TileMode.CLAMP));

        // Inner top highlight gives the pane thickness.
        innerRimPaint.setShader(new LinearGradient(0f, 0f, 0f, h * 0.58f,
                new int[]{withAlpha(Color.WHITE, dark ? 52 : 120),
                        withAlpha(Color.WHITE, 0)},
                new float[]{0f, 1f}, Shader.TileMode.CLAMP));

        selectedPaint.setShader(new LinearGradient(0f, 0f, w, h,
                new int[]{withAlpha(brand, dark ? 58 : 44),
                        withAlpha(brandSoft, dark ? 40 : 30),
                        withAlpha(Color.WHITE, 0)},
                new float[]{0f, 0.55f, 1f}, Shader.TileMode.CLAMP));
    }

    private void applyPhaseToShaders(int w, int h) {
        if (!ambient || Float.isNaN(lastShaderPhase) || phase == lastShaderPhase) return;
        lastShaderPhase = phase;
        Shader sheen = sheenPaint.getShader();
        if (sheen != null) {
            float dx = (float) Math.sin(phase) * w * 0.11f;
            shaderMatrix.reset();
            shaderMatrix.setTranslate(dx, dx * 0.4f);
            sheen.setLocalMatrix(shaderMatrix);
        }
        Shader caustic = causticPaint.getShader();
        if (caustic != null) {
            float cx = (float) Math.cos(phase * 0.8f) * w * 0.05f;
            float cy = (float) Math.sin(phase * 1.07f) * h * 0.045f;
            shaderMatrix.reset();
            shaderMatrix.setTranslate(cx, cy);
            caustic.setLocalMatrix(shaderMatrix);
        }
    }

    @Override
    public void draw(Canvas canvas) {
        if (GlassBackdrop.isCapturing()) return;
        Rect bounds = getBounds();
        if (bounds.isEmpty()) return;
        rect.set(bounds);
        int w = bounds.width();
        int h = bounds.height();
        if (w != cacheW || h != cacheH) {
            cacheW = w;
            cacheH = h;
            cacheDirty = true;
        }
        ensureShaders(w, h);
        applyPhaseToShaders(w, h);
        computeRadii(w, h);

        boolean uniform = !topOnlyCorners;
        float radius = radii[0];
        boolean liveAmbient = ambient && uniform;

        View host = hostRef == null ? null : hostRef.get();
        GlassBackdrop.Capture liveCapture = null;
        float hostX = Float.NaN;
        float hostY = Float.NaN;
        boolean usesBackdrop = blurEnabled && (explicitBackdrop != null || ambient);
        if (usesBackdrop) {
            if (explicitBackdrop != null) {
                liveCapture = explicitBackdrop;
                if (host != null) {
                    host.getLocationOnScreen(hostLoc);
                    hostX = hostLoc[0];
                    hostY = hostLoc[1];
                }
            } else if (host != null) {
                liveCapture = GlassBackdrop.captureFor(host);
                host.getLocationOnScreen(hostLoc);
                hostX = hostLoc[0];
                hostY = hostLoc[1];
            }
        }
        long captureTime = liveCapture == null ? -1L : liveCapture.time;
        if (cacheDirty || cacheBitmap == null || cacheSelected != selected
                || cacheBackdrop != liveCapture || cacheBackdropTime != captureTime
                || (liveCapture != null && !Float.isNaN(hostX)
                    && (cacheHostX != hostX || cacheHostY != hostY))
                || (!liveAmbient && ambient && cachePhase != phase)) {
            renderCache(w, h, uniform, radius, liveAmbient, liveCapture, hostX, hostY);
            cacheDirty = false;
            cacheSelected = selected;
            cacheBackdrop = liveCapture;
            cacheBackdropTime = captureTime;
            cacheHostX = hostX;
            cacheHostY = hostY;
            cachePhase = phase;
        }

        cachePaint.setAlpha(drawAlpha);
        canvas.drawBitmap(cacheBitmap, 0f, 0f, cachePaint);

        if (liveAmbient) {
            // Phase-animated layers stay live so the cached base is reused
            // between frames while the sheen and caustic drift.
            canvas.drawRoundRect(rect, radius, radius, causticPaint);
            canvas.drawRoundRect(rect, radius, radius, sheenPaint);
            drawRims(canvas, true, radius);
        }

        boolean interacting = (pressProgress > 0.01f && hotspotVisible)
                || (ringActive && ringProgress < 1f);
        if (interacting) {
            if (uniform) {
                clipPath.reset();
                clipPath.addRoundRect(rect, radius, radius, Path.Direction.CW);
                int interactionSave = canvas.save();
                canvas.clipPath(clipPath);
                drawInteraction(canvas, w, h);
                canvas.restoreToCount(interactionSave);
            } else {
                drawInteraction(canvas, w, h);
            }
        }

        if (pressProgress > 0.02f) {
            drawEdgeGlow(canvas, uniform, radius);
        }
    }

    private void renderCache(int w, int h, boolean uniform, float radius,
                             boolean liveAmbient, GlassBackdrop.Capture capture,
                             float hostX, float hostY) {
        if (cacheBitmap == null || cacheBitmap.getWidth() != w || cacheBitmap.getHeight() != h) {
            if (cacheBitmap != null) cacheBitmap.recycle();
            cacheBitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            cacheCanvas = new Canvas(cacheBitmap);
        }
        cacheBitmap.eraseColor(Color.TRANSPARENT);
        if (selectionOnly && !selected) {
            // Selection-only surfaces stay invisible until chosen; touch
            // feedback is still drawn live on top of the transparent cache.
            return;
        }
        Canvas c = cacheCanvas;
        c.save();
        if (!uniform) {
            clipPath.reset();
            clipPath.addRoundRect(rect, radii, Path.Direction.CW);
            c.clipPath(clipPath);
        }
        if (blurEnabled && (explicitBackdrop != null || ambient)) {
            if (uniform) {
                clipPath.reset();
                clipPath.addRoundRect(rect, radius, radius, Path.Direction.CW);
                int backdropSave = c.save();
                c.clipPath(clipPath);
                drawBackdrop(c, w, h, capture, hostX, hostY);
                c.restoreToCount(backdropSave);
            } else {
                drawBackdrop(c, w, h, capture, hostX, hostY);
            }
        }
        if (uniform) {
            c.drawRoundRect(rect, radius, radius, fillPaint);
            if (!liveAmbient) {
                c.drawRoundRect(rect, radius, radius, causticPaint);
            }
            c.drawRoundRect(rect, radius, radius, specularPaint);
            if (!liveAmbient) {
                c.drawRoundRect(rect, radius, radius, sheenPaint);
            }
            c.drawRoundRect(rect, radius, radius, bottomGlowPaint);
            if (selected || selectedTint) {
                c.drawRoundRect(rect, radius, radius, selectedPaint);
            }
        } else {
            c.drawRect(rect, fillPaint);
            c.drawRect(rect, causticPaint);
            c.drawRect(rect, specularPaint);
            c.drawRect(rect, sheenPaint);
            c.drawRect(rect, bottomGlowPaint);
            if (selected || selectedTint) {
                c.drawRect(rect, selectedPaint);
            }
        }
        c.restore();
        if (!liveAmbient) {
            drawRims(c, uniform, radius);
        }
    }

    private void drawRims(Canvas canvas, boolean uniform, float radius) {
        float inset = strokeWidth * 0.5f;
        float rimRadius = Math.max(0f, radius - inset);
        rimRect.set(rect.left + inset, rect.top + inset,
                rect.right - inset, rect.bottom - inset);
        if (uniform) {
            canvas.drawRoundRect(rimRect, rimRadius, rimRadius, rimPaint);
        } else {
            for (int i = 0; i < 8; i++) {
                rimRadii[i] = Math.max(0f, radii[i] - inset);
            }
            rimPath.reset();
            rimPath.addRoundRect(rimRect, rimRadii, Path.Direction.CW);
            canvas.drawPath(rimPath, rimPaint);
        }
        rimRect.inset(strokeWidth * 1.1f, strokeWidth * 1.1f);
        rimRadius = Math.max(0f, rimRadius - strokeWidth * 1.1f);
        if (uniform) {
            canvas.drawRoundRect(rimRect, rimRadius, rimRadius, innerRimPaint);
        } else {
            for (int i = 0; i < 8; i++) {
                rimRadii[i] = Math.max(0f, rimRadii[i] - strokeWidth * 1.1f);
            }
            rimPath.reset();
            rimPath.addRoundRect(rimRect, rimRadii, Path.Direction.CW);
            canvas.drawPath(rimPath, innerRimPaint);
        }
    }

    private void drawEdgeGlow(Canvas canvas, boolean uniform, float radius) {
        float totalInset = strokeWidth * 2.2f;
        rimRect.set(rect.left + totalInset, rect.top + totalInset,
                rect.right - totalInset, rect.bottom - totalInset);
        float rimRadius = Math.max(0f, radius - totalInset);
        edgeGlowPaint.setColor(withAlpha(
                selectedTint || (selectionOnly && selected) ? brand : Color.WHITE,
                Math.round((dark ? 120 : 170) * pressProgress)));
        if (uniform) {
            canvas.drawRoundRect(rimRect, rimRadius, rimRadius, edgeGlowPaint);
        } else {
            for (int i = 0; i < 8; i++) {
                rimRadii[i] = Math.max(0f, radii[i] - totalInset);
            }
            rimPath.reset();
            rimPath.addRoundRect(rimRect, rimRadii, Path.Direction.CW);
            canvas.drawPath(rimPath, edgeGlowPaint);
        }
    }

    private void computeRadii(int w, int h) {
        float r;
        if (circle) {
            r = Math.min(w, h) / 2f;
        } else {
            r = Math.min(cornerRadius, Math.min(w, h) / 2f);
        }
        radii[0] = radii[1] = radii[2] = radii[3] = r;
        radii[4] = radii[5] = radii[6] = radii[7] = topOnlyCorners ? 0f : r;
    }

    private void drawBackdrop(Canvas canvas, int w, int h,
                              GlassBackdrop.Capture cap, float hostX, float hostY) {
        if (cap == null || cap.bitmap == null || cap.bitmap.isRecycled()
                || cap.width <= 0 || cap.height <= 0) {
            return;
        }
        float bw = cap.bitmap.getWidth();
        float bh = cap.bitmap.getHeight();
        float viewX = rect.left;
        float viewY = rect.top;
        if (!Float.isNaN(hostX)) {
            viewX = hostX;
            viewY = hostY;
        } else if (cap.x == 0 && cap.y == 0) {
            // No host and no offset: assume drawable bounds are screen-relative.
            viewX = 0f;
            viewY = 0f;
        }
        float scaleX = bw / (float) cap.width;
        float scaleY = bh / (float) cap.height;
        float sx0 = (viewX - cap.x) * scaleX;
        float sy0 = (viewY - cap.y) * scaleY;
        float sx1 = sx0 + w * scaleX;
        float sy1 = sy0 + h * scaleY;
        float dstLeft = 0f, dstTop = 0f, dstRight = w, dstBottom = h;
        float pxToDstX = w / Math.max(1f, sx1 - sx0);
        float pxToDstY = h / Math.max(1f, sy1 - sy0);
        if (sx0 < 0f) {
            dstLeft += -sx0 * pxToDstX;
            sx0 = 0f;
        }
        if (sy0 < 0f) {
            dstTop += -sy0 * pxToDstY;
            sy0 = 0f;
        }
        if (sx1 > bw) {
            dstRight -= (sx1 - bw) * pxToDstX;
            sx1 = bw;
        }
        if (sy1 > bh) {
            dstBottom -= (sy1 - bh) * pxToDstY;
            sy1 = bh;
        }
        if (sx1 <= sx0 || sy1 <= sy0 || dstRight <= dstLeft || dstBottom <= dstTop) return;
        srcRect.set(Math.round(sx0), Math.round(sy0), Math.round(sx1), Math.round(sy1));
        // Slight lens magnification around the centre gives the pane thickness.
        float insetX = w * 0.012f;
        float insetY = h * 0.012f;
        dstRect.set(dstLeft - insetX, dstTop - insetY, dstRight + insetX, dstBottom + insetY);
        canvas.drawBitmap(cap.bitmap, srcRect, dstRect, backdropPaint);
    }

    private void drawInteraction(Canvas canvas, int w, int h) {
        if (pressProgress > 0.01f && hotspotVisible) {
            float hx = clamp(hotspotX, 0f, (float) w);
            float hy = clamp(hotspotY, 0f, (float) h);
            float radius = Math.max(w, h) * (0.42f + 0.34f * pressProgress);
            int bloomAlpha = Math.round((brandFill ? 150 : (dark ? 96 : 138)) * pressProgress);
            int tintAlpha = Math.round((dark ? 54 : 34) * pressProgress);
            hotspotPaint.setShader(new RadialGradient(hx, hy, radius,
                    new int[]{withAlpha(Color.WHITE, bloomAlpha),
                            withAlpha(brand, tintAlpha),
                            withAlpha(Color.WHITE, 0)},
                    new float[]{0f, 0.38f, 1f}, Shader.TileMode.CLAMP));
            canvas.drawRect(rect, hotspotPaint);

            float coreRadius = Math.max(24f * density, radius * 0.3f);
            hotspotCorePaint.setShader(new RadialGradient(hx, hy, coreRadius,
                    new int[]{withAlpha(Color.WHITE, Math.round(150 * pressProgress)),
                            withAlpha(Color.WHITE, Math.round(40 * pressProgress)),
                            withAlpha(Color.WHITE, 0)},
                    new float[]{0f, 0.45f, 1f}, Shader.TileMode.CLAMP));
            canvas.drawRect(rect, hotspotCorePaint);

            pointerRingPaint.setStrokeWidth(1.6f * density);
            pointerRingPaint.setColor(withAlpha(Color.WHITE, Math.round(120 * pressProgress)));
            canvas.drawCircle(hx, hy, coreRadius * 0.78f, pointerRingPaint);
            pointerRingPaint.setColor(withAlpha(brandFill ? Color.WHITE : brand,
                    Math.round(64 * pressProgress)));
            canvas.drawCircle(hx, hy, coreRadius * 0.94f, pointerRingPaint);
        }

        if (ringActive && ringProgress < 1f) {
            float maxR = Math.max(rect.width(), rect.height()) * 0.62f + 16f * density;
            float radius = 10f * density + maxR * easeOut(ringProgress);
            float alpha = (1f - ringProgress) * (dark ? 150 : 190);
            releasePaint.setStrokeWidth(Math.max(1f, (1f - ringProgress) * 2.4f * density));
            releasePaint.setColor(withAlpha(Color.WHITE, Math.round(alpha)));
            canvas.drawCircle(clamp(ringX, 0f, rect.width()), clamp(ringY, 0f, rect.height()),
                    radius, releasePaint);
            releasePaint.setStrokeWidth(Math.max(1f, (1f - ringProgress) * 1.2f * density));
            releasePaint.setColor(withAlpha(selectedTint ? brand : brand, Math.round(alpha * 0.55f)));
            canvas.drawCircle(clamp(ringX, 0f, rect.width()), clamp(ringY, 0f, rect.height()),
                    radius * 0.72f, releasePaint);
        }
    }

    @Override
    public void getOutline(Outline outline) {
        Rect bounds = getBounds();
        if (bounds.isEmpty()) {
            outline.setEmpty();
            return;
        }
        int w = bounds.width();
        int h = bounds.height();
        computeRadii(w, h);
        if (topOnlyCorners) {
            Path path = new Path();
            path.addRoundRect(new RectF(bounds), radii, Path.Direction.CW);
            outline.setPath(path);
        } else {
            outline.setRoundRect(bounds, radii[0]);
        }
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

    private static float easeOut(float t) {
        float inv = 1f - t;
        return 1f - inv * inv * inv;
    }

    private static float clamp(float value, float min, float max) {
        return value < min ? min : (value > max ? max : value);
    }

    private static int mix(int a, int b, float t) {
        int ar = Color.red(a), ag = Color.green(a), ab = Color.blue(a);
        int br = Color.red(b), bg = Color.green(b), bb = Color.blue(b);
        return Color.rgb(
                Math.round(ar + (br - ar) * t),
                Math.round(ag + (bg - ag) * t),
                Math.round(ab + (bb - ab) * t));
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
