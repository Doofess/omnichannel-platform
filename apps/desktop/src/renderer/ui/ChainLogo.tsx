import { useBrand } from '../app/Providers';
import goldsLogoUrl from './brand/golds-logo.png';
import './ui.css';

/**
 * The company's own badge (D370, D373): the Gold's logo under the Gold's look, nothing under GymBro's, whose logo
 * shows only on sign-in. Decorative (the name sits beside it), so no text alternative. The file is already clipped to
 * its round badge (D540). When the operator-set theme exists, it supplies the image here.
 */
export function ChainLogo() {
  if (useBrand() !== 'golds') return null;
  return <img className="chain-logo" src={goldsLogoUrl} alt="" draggable={false} data-testid="chain-logo" />;
}
