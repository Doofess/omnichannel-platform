import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../src/theme/ThemeProvider';
import { MediaImage } from '../src/ui/MediaImage';

jest.mock('expo-image', () => {
  const { View } = require('react-native');
  return { Image: (props: object) => <View {...props} /> };
});

const media = {
  media_id: 'media-1',
  url: 'https://signed.test/a?sig=1',
  expires_at: '2026-10-25T10:00:00Z',
  content_type: 'image/jpeg',
  byte_size: 10,
};
const wrap = async (ui: React.ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);

it('uses media_id as cache key', async () => {
  await wrap(<MediaImage media={media} style={{}} accessibilityLabel="Photo" testID="img" />);
  const img = screen.getByTestId('img');
  expect(img.props.source).toEqual({ uri: media.url, cacheKey: 'media-1' });
  expect(img.props.recyclingKey).toBe('media-1');
});

it('calls onExpired once on load error', async () => {
  const onExpired = jest.fn();
  await wrap(<MediaImage media={media} style={{}} accessibilityLabel="Photo" testID="img" onExpired={onExpired} />);
  await fireEvent(screen.getByTestId('img'), 'error', { error: 'expired' });
  await fireEvent(screen.getByTestId('img'), 'error', { error: 'expired' });
  expect(onExpired).toHaveBeenCalledTimes(1);
});

it('renders placeholder for null', async () => {
  await wrap(<MediaImage media={null} style={{}} accessibilityLabel="Photo" testID="img" />);
  expect(screen.getByTestId('img-placeholder')).toBeTruthy();
  expect(screen.queryByTestId('img')).toBeNull();
});
