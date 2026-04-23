import { useMemo, useState } from 'react';
import {
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ImageResizeMode,
  type ImageStyle,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

const AnimatedImage = Animated.createAnimatedComponent(Image);

type BottleImageViewProps = {
  uri: string | null | undefined;
  theme: any;
  containerStyle?: StyleProp<ViewStyle>;
  imageStyle?: StyleProp<ImageStyle>;
  resizeMode?: ImageResizeMode;
  placeholderLabel?: string;
  enableViewer?: boolean;
};

function createViewerStyles(theme: any) {
  return StyleSheet.create({
    frame: {
      width: '100%',
      overflow: 'hidden',
      justifyContent: 'center',
      alignItems: 'center',
      backgroundColor: theme.surfaceSoft,
      borderWidth: 1,
      borderColor: theme.border,
    },
    placeholder: {
      justifyContent: 'center',
      alignItems: 'center',
      backgroundColor: theme.surfaceSoft,
    },
    placeholderText: {
      color: theme.textSoft,
      fontWeight: '700',
    },
    viewerRoot: {
      flex: 1,
      backgroundColor: 'rgba(5, 7, 10, 0.96)',
    },
    dismissLayer: {
      ...StyleSheet.absoluteFillObject,
    },
    closeButton: {
      position: 'absolute',
      top: 56,
      right: 20,
      zIndex: 3,
      backgroundColor: 'rgba(19, 24, 29, 0.88)',
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderWidth: 1,
      borderColor: 'rgba(255,255,255,0.08)',
    },
    closeButtonText: {
      color: '#f6efe8',
      fontWeight: '800',
      fontSize: 13,
    },
    viewerContent: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      paddingHorizontal: 18,
      paddingVertical: 72,
    },
    viewerFrame: {
      width: '100%',
      maxWidth: 560,
      aspectRatio: 0.68,
      borderRadius: 24,
      overflow: 'hidden',
      backgroundColor: '#11161a',
      borderWidth: 1,
      borderColor: 'rgba(255,255,255,0.08)',
    },
    viewerHint: {
      position: 'absolute',
      bottom: 22,
      alignSelf: 'center',
      color: '#d1c3b6',
      fontSize: 12,
      fontWeight: '700',
      letterSpacing: 0.3,
    },
  });
}

export function BottleImageView({
  uri,
  theme,
  containerStyle,
  imageStyle,
  resizeMode = 'contain',
  placeholderLabel = 'No bottle image',
  enableViewer = true,
}: BottleImageViewProps) {
  const [isViewerOpen, setIsViewerOpen] = useState(false);
  const styles = useMemo(() => createViewerStyles(theme), [theme]);
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const panStartX = useSharedValue(0);
  const panStartY = useSharedValue(0);

  const pinchGesture = Gesture.Pinch()
    .onUpdate((event) => {
      scale.value = Math.min(4, Math.max(1, savedScale.value * event.scale));
    })
    .onEnd(() => {
      savedScale.value = scale.value;
      if (savedScale.value <= 1.02) {
        savedScale.value = 1;
        scale.value = withTiming(1);
        translateX.value = withTiming(0);
        translateY.value = withTiming(0);
      }
    });

  const panGesture = Gesture.Pan()
    .onStart(() => {
      panStartX.value = translateX.value;
      panStartY.value = translateY.value;
    })
    .onUpdate((event) => {
      if (scale.value <= 1.01) {
        return;
      }
      translateX.value = panStartX.value + event.translationX;
      translateY.value = panStartY.value + event.translationY;
    })
    .onEnd(() => {
      if (scale.value <= 1.01) {
        translateX.value = withTiming(0);
        translateY.value = withTiming(0);
      }
    });

  const composedGesture = Gesture.Simultaneous(pinchGesture, panGesture);
  const animatedImageStyle = useAnimatedStyle(() => ({
    transform: [
      { scale: scale.value },
      { translateX: translateX.value },
      { translateY: translateY.value },
    ],
  }));

  function closeViewer() {
    setIsViewerOpen(false);
    scale.value = 1;
    savedScale.value = 1;
    translateX.value = 0;
    translateY.value = 0;
  }

  if (!uri) {
    return (
      <View style={[styles.frame, styles.placeholder, containerStyle]}>
        <Text style={styles.placeholderText}>{placeholderLabel}</Text>
      </View>
    );
  }

  return (
    <>
      <Pressable
        onPress={() => {
          if (enableViewer) {
            setIsViewerOpen(true);
          }
        }}
      >
        <View style={[styles.frame, containerStyle]}>
          <Image source={{ uri }} style={imageStyle} resizeMode={resizeMode} />
        </View>
      </Pressable>
      <Modal visible={isViewerOpen} animationType="fade" transparent onRequestClose={closeViewer}>
        <View style={styles.viewerRoot}>
          <Pressable style={styles.dismissLayer} onPress={closeViewer} />
          <Pressable style={styles.closeButton} onPress={closeViewer}>
            <Text style={styles.closeButtonText}>Close</Text>
          </Pressable>
          <View style={styles.viewerContent}>
            <GestureDetector gesture={composedGesture}>
              <View style={styles.viewerFrame}>
                <AnimatedImage
                  source={{ uri }}
                  resizeMode="contain"
                  style={[
                    {
                      width: '100%',
                      height: '100%',
                    },
                    animatedImageStyle,
                  ]}
                />
              </View>
            </GestureDetector>
          </View>
          <Text style={styles.viewerHint}>Tap outside to dismiss. Pinch to zoom.</Text>
        </View>
      </Modal>
    </>
  );
}
