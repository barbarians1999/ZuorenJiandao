import { initGlassControls } from './glassControls';
import { initPopupGrow } from './popupGrow';

/** Starts the WebGL2 glass controls and the spring-grow menus. Returns a disposer. */
export function initLiquidGlassMotion(): () => void {
  const stopControls = initGlassControls();
  const stopPopups = initPopupGrow();
  return () => {
    stopControls();
    stopPopups();
  };
}
