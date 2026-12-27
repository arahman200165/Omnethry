import { excerptParts, type SearchExcerpt } from '@omnethry/contracts/search';
import { Text, type TextProps } from 'react-native';
import { useTheme } from '../theme';

/** Text with the parts that matched marked, by weight and line as well as colour. */
export function Excerpt({ value, ...text }: { value: SearchExcerpt } & TextProps) {
  const { colors } = useTheme();
  return (
    <Text {...text}>
      {excerptParts(value).map((part, index) =>
        part.matched ? (
          <Text key={index} style={{ fontWeight: '700', backgroundColor: colors.surfaceRaised }}>
            {part.text}
          </Text>
        ) : (
          part.text
        ),
      )}
    </Text>
  );
}
