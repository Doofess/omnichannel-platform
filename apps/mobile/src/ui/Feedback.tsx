import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLocale } from '../i18n/LocaleProvider';
import { space } from '../theme/tokens';
import { Button } from './Button';
import { Sheet } from './Sheet';
import { Text } from './Text';

type Message = { title: string; lines: string[] };
type Feedback = { success: (title: string, lines?: string[]) => void };

const FeedbackContext = createContext<Feedback | null>(null);

/**
 * One confirmation window for the whole app, mounted at the root so it survives `router.back()`. It never closes on
 * its own: the person closes it with the button.
 */
export function FeedbackProvider({ children }: { children?: ReactNode }) {
  const { t } = useLocale();
  const [message, setMessage] = useState<Message | null>(null);
  const success = useCallback((title: string, lines: string[] = []) => setMessage({ title, lines }), []);
  const value = useMemo(() => ({ success }), [success]);
  return (
    <FeedbackContext.Provider value={value}>
      {children}
      <Sheet visible={message !== null} onClose={() => setMessage(null)} title={message?.title ?? ''} testID="success" showClose={false}>
        <View style={styles.body}>
          {message?.lines.map((line, i) => (
            <Text key={i}>{line}</Text>
          ))}
          <Button title={t('feedback.close')} onPress={() => setMessage(null)} testID="success-close" />
        </View>
      </Sheet>
    </FeedbackContext.Provider>
  );
}

export function useFeedback(): Feedback {
  const ctx = useContext(FeedbackContext);
  if (!ctx) throw new Error('useFeedback needs a FeedbackProvider');
  return ctx;
}

const styles = StyleSheet.create({
  body: { gap: space.m },
});
