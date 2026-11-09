import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { Opportunity } from '@/components/opportunity-card';
import { AgriColors } from '@/constants/agrio-design';
import { apiRequest } from '@/services/api';

export default function OpportunityDetailsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [opportunity, setOpportunity] = useState<Opportunity | null>(null);
  const [result, setResult] = useState<{
    id: string;
    status: 'loading' | 'ready' | 'error';
    error?: string;
  }>({ id, status: 'loading' });
  const [applicationLinkError, setApplicationLinkError] = useState<string | null>(null);

  async function openApplicationSite() {
    if (!opportunity?.officialApplicationUrl) return;
    setApplicationLinkError(null);
    try {
      await Linking.openURL(opportunity.officialApplicationUrl);
    } catch {
      setApplicationLinkError('Unable to open the official application site.');
    }
  }

  useEffect(() => {
    let active = true;
    void Promise.resolve()
      .then(() => {
        if (!id) throw new Error('Opportunity ID is missing.');
        return apiRequest<{ opportunity: Opportunity }>(
          `/opportunities/${encodeURIComponent(id)}`,
        );
      })
      .then(({ opportunity: result }) => {
        if (active) {
          setOpportunity(result);
          setResult({ id, status: 'ready' });
        }
      })
      .catch((requestError: unknown) => {
        if (active) {
          setResult({
            id,
            status: 'error',
            error: requestError instanceof Error
              ? requestError.message
              : 'Unable to load this opportunity.',
          });
        }
      })

    return () => {
      active = false;
    };
  }, [id]);

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={() => router.back()}
          style={styles.backButton}>
          <Text style={styles.backText}>‹</Text>
        </Pressable>
        <Text style={styles.headerTitle}>Opportunity details</Text>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {result.id !== id || result.status === 'loading' ? (
          <Text style={styles.message}>Loading opportunity…</Text>
        ) : null}
        {result.id === id && result.status === 'error' ? (
          <Text accessibilityLiveRegion="polite" style={styles.message}>
            {result.error}
          </Text>
        ) : null}
        {result.id === id && result.status === 'ready' && opportunity ? (
          <>
            <Text style={styles.category}>{opportunity.category}</Text>
            <Text style={styles.title}>{opportunity.title}</Text>
            <Text style={styles.organisation}>{opportunity.organisation}</Text>
            <Text style={styles.meta}>{opportunity.location}</Text>
            <Text style={styles.meta}>Closing date: {opportunity.closingDate}</Text>

            <DetailSection title="About this opportunity">
              <Text style={styles.body}>{opportunity.description}</Text>
            </DetailSection>
            <DetailSection title="Eligibility">
              <DetailList items={opportunity.eligibilityRequirements ?? []} />
            </DetailSection>
            <DetailSection title="Education requirements">
              <DetailList items={opportunity.educationRequirements ?? []} />
            </DetailSection>
            <DetailSection title="Requirements">
              <DetailList items={opportunity.requirements ?? []} />
            </DetailSection>
            <DetailSection title="Skills">
              <DetailList items={opportunity.skillsRequirements ?? []} />
            </DetailSection>

            {opportunity.officialApplicationUrl ? (
              <Pressable
                accessibilityRole="link"
                onPress={() => void openApplicationSite()}
                style={({ pressed }) => [styles.applyButton, pressed && styles.pressed]}>
                <Text style={styles.applyText}>Visit official application site</Text>
              </Pressable>
            ) : (
              <Text style={styles.muted}>No application link was provided.</Text>
            )}
            {applicationLinkError ? (
              <Text accessibilityLiveRegion="polite" style={styles.message}>
                {applicationLinkError}
              </Text>
            ) : null}
            <Text style={styles.disclaimer}>
              Opening the external site does not submit an application.
            </Text>
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function DetailSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

function DetailList({ items }: { items: string[] }) {
  return items.length > 0 ? (
    <View style={styles.list}>
      {items.map((item, index) => (
        <Text key={`${index}-${item}`} style={styles.body}>
          • {item}
        </Text>
      ))}
    </View>
  ) : (
    <Text style={styles.muted}>Not provided by the listing organisation.</Text>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: AgriColors.canvas,
  },
  header: {
    minHeight: 56,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: AgriColors.paper,
    borderBottomWidth: 1,
    borderBottomColor: AgriColors.border,
  },
  backButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backText: {
    color: AgriColors.text,
    fontSize: 28,
    lineHeight: 30,
  },
  headerTitle: {
    color: AgriColors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  content: {
    width: '100%',
    maxWidth: 600,
    alignSelf: 'center',
    padding: 20,
    paddingBottom: 36,
  },
  message: {
    color: AgriColors.muted,
    fontSize: 14,
    lineHeight: 21,
  },
  category: {
    color: AgriColors.success,
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  title: {
    marginTop: 8,
    color: AgriColors.text,
    fontSize: 24,
    lineHeight: 30,
    fontWeight: '700',
  },
  organisation: {
    marginTop: 8,
    color: AgriColors.text,
    fontSize: 15,
    fontWeight: '600',
  },
  meta: {
    marginTop: 6,
    color: AgriColors.muted,
    fontSize: 13,
  },
  section: {
    marginTop: 24,
  },
  sectionTitle: {
    marginBottom: 8,
    color: AgriColors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  body: {
    color: AgriColors.text,
    fontSize: 14,
    lineHeight: 21,
  },
  muted: {
    color: AgriColors.muted,
    fontSize: 13,
  },
  list: {
    gap: 8,
  },
  applyButton: {
    minHeight: 48,
    marginTop: 28,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: AgriColors.forest,
  },
  applyText: {
    color: AgriColors.paper,
    fontSize: 14,
    fontWeight: '700',
  },
  disclaimer: {
    marginTop: 10,
    color: AgriColors.muted,
    fontSize: 12,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.82,
  },
});
