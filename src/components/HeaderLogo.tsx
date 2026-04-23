import { Image, Text, View } from 'react-native';

type HeaderLogoProps = {
  styles: any;
  subtitle?: string;
};

export function HeaderLogo({
  styles,
  subtitle = 'Bottle inventory',
}: HeaderLogoProps) {
  return (
    <View style={styles.headerLogoCard}>
      <Image source={require('../../assets/logo.png')} style={styles.headerLogoImage} resizeMode="contain" />
      {subtitle ? <Text style={styles.headerLogoSubtitle}>{subtitle}</Text> : null}
    </View>
  );
}
