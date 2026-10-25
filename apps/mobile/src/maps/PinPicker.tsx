import { Platform, StyleSheet } from 'react-native';
import MapView, { Marker, PROVIDER_GOOGLE } from 'react-native-maps';

export type Pin = { lat: number; lng: number };

// Sarona, Tel Aviv: where the marker starts when there is no saved pin and no parsed link (plan 17, ruling 12).
const SARONA: Pin = { lat: 32.0718, lng: 34.7867 };

/**
 * One draggable marker on a map: Google on Android (needs the build's key), Apple Maps on iOS. The caller rounds the
 * coordinates it receives.
 */
export function PinPicker({ value, onChange }: { value: Pin | null; onChange: (pin: Pin) => void }) {
  const pin = value ?? SARONA;
  return (
    <MapView
      style={styles.map}
      provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined}
      region={{ latitude: pin.lat, longitude: pin.lng, latitudeDelta: 0.01, longitudeDelta: 0.01 }}
      onPress={(e) => onChange({ lat: e.nativeEvent.coordinate.latitude, lng: e.nativeEvent.coordinate.longitude })}
      testID="pin-map"
    >
      <Marker
        draggable
        coordinate={{ latitude: pin.lat, longitude: pin.lng }}
        onDragEnd={(e) => onChange({ lat: e.nativeEvent.coordinate.latitude, lng: e.nativeEvent.coordinate.longitude })}
      />
    </MapView>
  );
}

const styles = StyleSheet.create({
  map: { width: '100%', height: 260, borderRadius: 12 },
});
