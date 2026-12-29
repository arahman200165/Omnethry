import { logoMark } from '@omnethry/design';
import Svg, { Path } from 'react-native-svg';

/** The Omnethry mark, which is decoration beside words that say where one is. */
export function Logo({ size }: { size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 120 120">
      {logoMark.map((link) => (
        <Path key={link.color} d={link.d} fill={link.color} />
      ))}
    </Svg>
  );
}
