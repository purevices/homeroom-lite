import { GlassLayer, GlassStyles, type GlassOptics } from "../liquid-glass/glass-layer";
import "../liquid-glass/glass.css";

// Homeroom's one glass: a little gray, a little see-through, the same in every theme. Drawn by
// the liquid-glass engine (components/liquid-glass, MIT, github.com/bilalgursen/liquid-glass),
// which bends what is behind it and answers hover and press with springs. Without WebGL2 the
// host keeps its CSS look (--accent over --glass-blur), so give the host that look too.

/** iOS-style system gray glass with a thin light rim. */
const OPTICS: GlassOptics = {
  tintColor: "#3a3a3c", // always dark glass: translucent parents would otherwise read as a light page
  saturation: 1.6,
  dark: {
    tintColor: "#3a3a3c",
    tint: 0.5,
    borderColor: "#ffffff",
    borderAlpha: 0.22,
    outlineColor: "#000000",
    outlineAlpha: 0.2,
  },
};

type Props = {
  /** Cards and covers hold still; buttons swell and press (default). */
  still?: boolean;
  /** Frost what shows through, in px. */
  blur?: number;
  disabled?: boolean;
  /** Swell when this ancestor (a CSS selector) is hovered or pressed, e.g. the tile around an icon. Such glass is never dragged. */
  trigger?: string;
};

/**
 * Put it first inside a host marked `data-glass-host`. The host must be positioned (the glass
 * CSS makes it relative) and keeps its own CSS look until the glass draws.
 */
export function Glass({ still = false, blur = 6, disabled = false, trigger }: Props) {
  return (
    <GlassLayer
      material="clear"
      tint={0.5}
      blur={blur}
      swell={!still}
      pull={!still && !trigger}
      {...(trigger ? { trigger } : {})}
      disabled={disabled}
      optics={OPTICS}
    />
  );
}

/** The CSS the glass needs, once per page. */
export { GlassStyles };
