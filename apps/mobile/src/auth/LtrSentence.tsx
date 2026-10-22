import { Ltr } from '../ui/Ltr';
import { Text } from '../ui/Text';

const LRI = '⁦';
const PDI = '⁩';

/**
 * A localized sentence whose `value` (phone, email) was filled in by `t()`, which wraps it in bidi isolates. The
 * value is rendered as an `Ltr` child, so it reads left-to-right inside Hebrew text.
 */
export function LtrSentence({ text, value }: { text: string; value: string }) {
  const token = `${LRI}${value}${PDI}`;
  const at = text.indexOf(token);
  if (at < 0) return <Text>{text}</Text>;
  return (
    <Text>
      {text.slice(0, at)}
      <Ltr>{value}</Ltr>
      {text.slice(at + token.length)}
    </Text>
  );
}
