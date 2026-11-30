import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AgriColors } from '@/constants/agrio-design';

export type Opportunity = {
  id: string;
  title: string;
  organisation: string;
  category: string;
  location: string;
  openingDate?: string | null;
  closingDate: string;
  description?: string;
  requirements?: string[];
  educationRequirements?: string[];
  skillsRequirements?: string[];
  fundingBenefits?: string | null;
  applicationInstructions?: string | null;
  officialApplicationUrl?: string | null;
  advertUrl?: string | null;
  sourceName?: string | null;
  sourceUrl?: string | null;
  matchScore?: number;
  matchReasons?: string[];
};

export function MatchDisclaimer() {
  return (
    <Text style={styles.matchDisclaimer}>
      Profile matches are based on available details and do not guarantee an application outcome.
    </Text>
  );
}

export function OpportunityCard({ opportunity }: { opportunity: Opportunity }) {
  const router = useRouter();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push({
        pathname: '/opportunity/[id]',
        params: { id: opportunity.id },
      })}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
      <View style={styles.topRow}>
        <Text style={styles.category}>{opportunity.category}</Text>
        <Text style={styles.closing}>Closes {opportunity.closingDate}</Text>
      </View>
      <Text style={styles.title}>{opportunity.title}</Text>
      <Text style={styles.organisation}>{opportunity.organisation}</Text>
      <Text style={styles.location}>{opportunity.location}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: 16,
    marginBottom: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: AgriColors.border,
    backgroundColor: AgriColors.paper,
    shadowColor: AgriColors.darkBrown,
    shadowOpacity: 0.1,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  category: {
    color: AgriColors.success,
    fontSize: 11,
    fontWeight: '700',
  },
  closing: {
    color: AgriColors.darkBrown,
    fontSize: 10,
    fontWeight: '800',
    paddingHorizontal: 7,
    paddingVertical: 5,
    borderRadius: 7,
    overflow: 'hidden',
    backgroundColor: AgriColors.harvest,
  },
  title: {
    marginTop: 10,
    color: AgriColors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  organisation: {
    marginTop: 5,
    color: AgriColors.text,
    fontSize: 12,
  },
  location: {
    marginTop: 5,
    color: AgriColors.muted,
    fontSize: 11,
  },
  matchDisclaimer: {
    marginTop: 4,
    color: AgriColors.muted,
    fontSize: 10,
    lineHeight: 14,
  },
  pressed: {
    opacity: 0.8,
  },
});
