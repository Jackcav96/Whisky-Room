import { useEffect, useMemo, useState } from 'react';
import {
  LayoutAnimation,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  UIManager,
  View,
} from 'react-native';

type ExpandableInfoCardProps = {
  title: string;
  body: string;
  theme: any;
  sectionHeadings?: string[];
  fallbackBullets?: string[];
  compactBullets?: string[];
  expandedSections?: ParsedSection[];
};

type ParsedSection = {
  heading: string;
  text?: string;
  body?: string;
};

function createStyles(theme: any) {
  return StyleSheet.create({
    card: {
      gap: 12,
      backgroundColor: theme.surface,
      borderRadius: 20,
      padding: 16,
      borderWidth: 1,
      borderColor: theme.border,
      marginBottom: 12,
    },
    row: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 12,
    },
    title: {
      color: theme.text,
      fontSize: 13,
      fontWeight: '800',
      textTransform: 'uppercase',
      letterSpacing: 0.8,
      flex: 1,
    },
    toggle: {
      backgroundColor: theme.surfaceSoft,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderWidth: 1,
      borderColor: theme.border,
    },
    toggleText: {
      color: theme.text,
      fontSize: 12,
      fontWeight: '800',
    },
    bulletRow: {
      flexDirection: 'row',
      gap: 10,
      alignItems: 'flex-start',
    },
    bulletDot: {
      color: theme.accentDeep,
      fontSize: 18,
      lineHeight: 18,
      marginTop: -1,
    },
    bulletText: {
      color: theme.textSoft,
      fontSize: 14,
      lineHeight: 20,
      flex: 1,
    },
    section: {
      gap: 6,
    },
    heading: {
      color: theme.text,
      fontSize: 14,
      fontWeight: '800',
    },
    paragraph: {
      color: theme.textSoft,
      fontSize: 14,
      lineHeight: 21,
    },
  });
}

function splitSentences(body: string) {
  return body
    .split(/(?<=[.!?])\s+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function cleanBullet(sentence: string) {
  const cleaned = sentence
    .replace(/\(\s*\)/g, '')
    .replace(/\.{3,}/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length < 8 || /\b(?:and|or|with|from|for|of|in|on|at|to|by|as)$/i.test(cleaned)) {
    return '';
  }
  if (/^(?:lot|lot no|dr|cask|batch)\.?$/i.test(cleaned)) {
    return '';
  }
  return cleaned;
}

function buildBullets(body: string, fallbackBullets?: string[]) {
  const sentences = splitSentences(body);
  const bullets = sentences
    .map(cleanBullet)
    .filter(Boolean)
    .slice(0, 6);
  if (bullets.length > 0) {
    return bullets;
  }
  return (fallbackBullets ?? []).map(cleanBullet).filter(Boolean).slice(0, 6);
}

function buildSections(title: string, body: string, sectionHeadings?: string[]): ParsedSection[] {
  const headings = sectionHeadings && sectionHeadings.length > 0
    ? sectionHeadings
    : title === 'History'
      ? ['Origins', 'Legacy', 'Why It Matters']
      : title === 'Tasting Notes'
        ? ['Aroma', 'Palate', 'Finish']
        : title === 'Production'
          ? ['Technique', 'Maturation', 'Character']
          : title === 'Interesting Facts'
            ? ['Overview', 'Standout Notes', 'Why It Matters']
            : ['Overview', 'Key Characteristics', 'Why It Matters'];
  const sentences = splitSentences(body);
  if (sentences.length === 0) {
    return [];
  }
  const chunkSize = Math.max(1, Math.ceil(sentences.length / headings.length));
  return headings
    .map((heading, index) => ({
      heading,
      text: sentences.slice(index * chunkSize, (index + 1) * chunkSize).join(' '),
    }))
    .filter((section) => section.text.trim() !== '');
}

export function ExpandableInfoCard({
  title,
  body,
  theme,
  sectionHeadings,
  fallbackBullets,
  compactBullets,
  expandedSections,
}: ExpandableInfoCardProps) {
  const [expanded, setExpanded] = useState(false);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const bullets = useMemo(
    () => (compactBullets && compactBullets.length > 0 ? compactBullets.map(cleanBullet).filter(Boolean) : buildBullets(body, fallbackBullets)),
    [body, compactBullets, fallbackBullets]
  );
  const sections = useMemo(
    () => (expandedSections && expandedSections.length > 0 ? expandedSections : buildSections(title, body, sectionHeadings)),
    [body, expandedSections, sectionHeadings, title]
  );

  useEffect(() => {
    if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
      UIManager.setLayoutAnimationEnabledExperimental(true);
    }
  }, []);

  if (body.trim() === '' && bullets.length === 0) {
    return null;
  }

  return (
    <View style={styles.card}>
      <View style={styles.row}>
        <Text style={styles.title}>{title}</Text>
        <Pressable
          style={styles.toggle}
          onPress={() => {
            LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
            setExpanded((current) => !current);
          }}
        >
          <Text style={styles.toggleText}>{expanded ? 'Show less' : 'Expand'}</Text>
        </Pressable>
      </View>
      {!expanded ? (
        bullets.map((bullet) => (
          <View key={`${title}-${bullet}`} style={styles.bulletRow}>
            <Text style={styles.bulletDot}>•</Text>
            <Text style={styles.bulletText}>{bullet}</Text>
          </View>
        ))
      ) : (
        sections.map((section) => (
          <View key={`${title}-${section.heading}`} style={styles.section}>
            <Text style={styles.heading}>{section.heading}</Text>
            <Text style={styles.paragraph}>{section.body ?? section.text}</Text>
          </View>
        ))
      )}
    </View>
  );
}
