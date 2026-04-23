import { Pressable, Text, View } from 'react-native';

import type { ProcessingToast } from '../types';

type ToastQueueProps = {
  items: ProcessingToast[];
  theme: {
    surface: string;
    border: string;
    text: string;
    textSoft: string;
    accent: string;
    accentContrast: string;
    warnBg: string;
    warnText: string;
  };
  onPress: (item: ProcessingToast) => void;
  onDismiss: (id: string) => void;
};

export function ToastQueue({ items, theme, onPress, onDismiss }: ToastQueueProps) {
  if (items.length === 0) {
    return null;
  }

  return (
    <View
      pointerEvents="box-none"
      style={{
        position: 'absolute',
        left: 12,
        right: 12,
        bottom: 18,
        gap: 10,
      }}
    >
      {items.map((item) => {
        const isPartial = item.variant === 'partial';
        return (
          <Pressable
            key={item.id}
            onPress={() => onPress(item)}
            style={{
              backgroundColor: isPartial ? theme.warnBg : theme.surface,
              borderColor: isPartial ? theme.warnText : theme.border,
              borderWidth: 1,
              borderRadius: 18,
              paddingHorizontal: 14,
              paddingVertical: 12,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
              <View
                style={{
                  backgroundColor: isPartial ? theme.warnText : theme.accent,
                  borderRadius: 999,
                  minWidth: 28,
                  minHeight: 28,
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginTop: 1,
                }}
              >
                <Text style={{ color: theme.accentContrast, fontSize: 11, fontWeight: '900' }}>
                  {isPartial ? '!' : 'OK'}
                </Text>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text
                  style={{
                    color: isPartial ? theme.warnText : theme.text,
                    fontSize: 13,
                    fontWeight: '800',
                  }}
                  numberOfLines={1}
                >
                  {item.title}
                </Text>
                <Text
                  style={{
                    color: isPartial ? theme.warnText : theme.textSoft,
                    fontSize: 13,
                    marginTop: 4,
                  }}
                  numberOfLines={2}
                >
                  {item.message}
                </Text>
              </View>
              <Pressable
                hitSlop={8}
                onPress={() => onDismiss(item.id)}
                style={{ paddingHorizontal: 4, paddingVertical: 2 }}
              >
                <Text style={{ color: isPartial ? theme.warnText : theme.textSoft, fontWeight: '800' }}>Close</Text>
              </Pressable>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}
