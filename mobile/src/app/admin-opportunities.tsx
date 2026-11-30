import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AgriColors } from '@/constants/agrio-design';
import { useAuth } from '@/services/auth-context';
import { authenticatedApiRequest } from '@/services/api';
import { toOpportunityRequirementList } from '@/services/opportunity-content';

const categories = [
  'Bursary',
  'Internship',
  'Learnership',
  'Graduate placement',
  'Programme',
  'Job',
] as const;
type OpportunityCategory = (typeof categories)[number];
type OpportunityStatus = 'draft' | 'published' | 'closed';
type AdminOpportunity = {
  id: string;
  title: string;
  description: string;
  category: OpportunityCategory;
  organisation: string;
  organizationId: string | null;
  requirements: string[];
  educationRequirements: string[];
  skillsRequirements: string[];
  location: string;
  openingDate: string | null;
  closingDate: string;
  fundingBenefits: string | null;
  applicationInstructions: string | null;
  officialApplicationUrl: string;
  sourceName: string | null;
  sourceUrl: string | null;
  advertUrl: string | null;
  status: OpportunityStatus;
};
type AdminListResponse = { items: AdminOpportunity[]; total: number };
type OpportunityForm = {
  title: string;
  description: string;
  category: OpportunityCategory;
  organisation: string;
  organizationId: string;
  requirements: string;
  educationRequirements: string;
  skillsRequirements: string;
  location: string;
  openingDate: string;
  closingDate: string;
  fundingBenefits: string;
  applicationInstructions: string;
  officialApplicationUrl: string;
  sourceName: string;
  sourceUrl: string;
  advertUrl: string;
  status: OpportunityStatus;
};

const emptyForm: OpportunityForm = {
  title: '',
  description: '',
  category: 'Internship',
  organisation: '',
  organizationId: '',
  requirements: '',
  educationRequirements: '',
  skillsRequirements: '',
  location: '',
  openingDate: '',
  closingDate: '',
  fundingBenefits: '',
  applicationInstructions: '',
  officialApplicationUrl: '',
  sourceName: '',
  sourceUrl: '',
  advertUrl: '',
  status: 'draft',
};

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

function toForm(opportunity: AdminOpportunity): OpportunityForm {
  return {
    title: opportunity.title,
    description: opportunity.description,
    category: opportunity.category,
    organisation: opportunity.organisation,
    organizationId: opportunity.organizationId ?? '',
    requirements: opportunity.requirements.join('\n'),
    educationRequirements: opportunity.educationRequirements.join('\n'),
    skillsRequirements: opportunity.skillsRequirements.join('\n'),
    location: opportunity.location,
    openingDate: opportunity.openingDate ?? '',
    closingDate: opportunity.closingDate,
    fundingBenefits: opportunity.fundingBenefits ?? '',
    applicationInstructions: opportunity.applicationInstructions ?? '',
    officialApplicationUrl: opportunity.officialApplicationUrl,
    sourceName: opportunity.sourceName ?? '',
    sourceUrl: opportunity.sourceUrl ?? '',
    advertUrl: opportunity.advertUrl ?? '',
    status: opportunity.status,
  };
}

function toPayload(form: OpportunityForm) {
  return {
    title: form.title.trim(),
    description: form.description.trim(),
    category: form.category,
    organisation: form.organisation.trim(),
    organizationId: form.organizationId.trim() || null,
    requirements: toOpportunityRequirementList(form.requirements),
    educationRequirements: toOpportunityRequirementList(form.educationRequirements),
    skillsRequirements: toOpportunityRequirementList(form.skillsRequirements),
    location: form.location.trim(),
    openingDate: form.openingDate.trim() || null,
    closingDate: form.closingDate.trim(),
    fundingBenefits: form.fundingBenefits.trim() || null,
    applicationInstructions: form.applicationInstructions.trim() || null,
    officialApplicationUrl: form.officialApplicationUrl.trim(),
    sourceName: form.sourceName.trim() || null,
    sourceUrl: form.sourceUrl.trim() || null,
    advertUrl: form.advertUrl.trim() || null,
    status: form.status,
  };
}

function statusLabel(status: OpportunityStatus): string {
  return status === 'closed' ? 'Archived' : status === 'published' ? 'Published' : 'Draft';
}

export default function AdminOpportunitiesScreen() {
  const router = useRouter();
  const { create } = useLocalSearchParams<{ create?: string }>();
  const { user, isLoading: isAuthLoading } = useAuth();
  const [items, setItems] = useState<AdminOpportunity[]>([]);
  const [search, setSearch] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [officialApplicationUrlError, setOfficialApplicationUrlError] = useState<string | null>(null);
  const [form, setForm] = useState<OpportunityForm | null>(
    () => create === '1' ? { ...emptyForm } : null,
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [deleteCandidate, setDeleteCandidate] = useState<AdminOpportunity | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (isAuthLoading || user?.role !== 'admin') return;
    let active = true;
    const query = new URLSearchParams({ page: '1', pageSize: '100' });
    if (search.trim()) query.set('search', search.trim());
    void authenticatedApiRequest<AdminListResponse>(`/admin/opportunities?${query}`)
      .then(({ items: loadedItems }) => {
        if (active) setItems(loadedItems);
      })
      .catch((error: unknown) => {
        if (active) {
          setLoadError(error instanceof Error ? error.message : 'Unable to load opportunities.');
        }
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isAuthLoading, reloadKey, search, user?.id, user?.role]);

  const groupedCounts = useMemo(() => ({
    draft: items.filter((item) => item.status === 'draft').length,
    published: items.filter((item) => item.status === 'published').length,
    closed: items.filter((item) => item.status === 'closed').length,
  }), [items]);

  function updateForm<K extends keyof OpportunityForm>(key: K, value: OpportunityForm[K]) {
    setForm((current) => current ? { ...current, [key]: value } : current);
    if (key === 'officialApplicationUrl') setOfficialApplicationUrlError(null);
  }

  function startCreate() {
    setActionError(null);
    setActionSuccess(null);
    setOfficialApplicationUrlError(null);
    setEditingId(null);
    setForm({ ...emptyForm });
  }

  function startEdit(opportunity: AdminOpportunity) {
    setActionError(null);
    setActionSuccess(null);
    setOfficialApplicationUrlError(null);
    setEditingId(opportunity.id);
    setForm(toForm(opportunity));
  }

  async function saveForm() {
    if (!form || isSaving) return;
    if (!isHttpsUrl(form.officialApplicationUrl.trim())) {
      setOfficialApplicationUrlError('Enter a valid URL beginning with https://.');
      return;
    }
    setOfficialApplicationUrlError(null);
    setIsSaving(true);
    setActionError(null);
    try {
      if (editingId) {
        await authenticatedApiRequest<{ opportunity: AdminOpportunity }>(
          `/opportunities/${encodeURIComponent(editingId)}`,
          { method: 'PATCH', body: JSON.stringify(toPayload(form)) },
        );
      } else {
        await authenticatedApiRequest<{ opportunity: AdminOpportunity }>(
          '/opportunities',
          { method: 'POST', body: JSON.stringify(toPayload({ ...form, status: 'draft' })) },
        );
      }
      setActionSuccess(editingId
        ? 'Opportunity changes saved.'
        : 'Opportunity draft saved.');
      setForm(null);
      setEditingId(null);
      setReloadKey((value) => value + 1);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Unable to save this opportunity.',
      );
    } finally {
      setIsSaving(false);
    }
  }

  async function changeStatus(opportunity: AdminOpportunity, status: OpportunityStatus) {
    setBusyId(opportunity.id);
    setActionError(null);
    try {
      await authenticatedApiRequest<{ opportunity: AdminOpportunity }>(
        `/opportunities/${encodeURIComponent(opportunity.id)}`,
        { method: 'PATCH', body: JSON.stringify({ status }) },
      );
      setReloadKey((value) => value + 1);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to update listing status.');
    } finally {
      setBusyId(null);
    }
  }

  function cancelDelete() {
    if (deleteCandidate && busyId === deleteCandidate.id) return;
    setDeleteCandidate(null);
    setDeleteError(null);
  }

  async function deleteEligibleOpportunity() {
    const opportunity = deleteCandidate;
    if (
      !opportunity ||
      (opportunity.status !== 'draft' && opportunity.status !== 'closed') ||
      busyId
    ) return;
    setBusyId(opportunity.id);
    setDeleteError(null);
    try {
      await authenticatedApiRequest<void>(
        `/admin/opportunities/${encodeURIComponent(opportunity.id)}`,
        { method: 'DELETE' },
      );
      setDeleteCandidate(null);
      setReloadKey((value) => value + 1);
    } catch (error) {
      setDeleteError(
        error instanceof Error ? error.message : 'Unable to permanently delete this opportunity.',
      );
    } finally {
      setBusyId(null);
    }
  }

  if (isAuthLoading) {
    return (
      <SafeAreaView style={styles.centered}>
        <ActivityIndicator color={AgriColors.success} />
        <Text style={styles.stateText}>Checking administrator access…</Text>
      </SafeAreaView>
    );
  }

  if (!user || user.role !== 'admin') {
    return (
      <SafeAreaView style={styles.centered}>
        <Text style={styles.title}>Administrator access required</Text>
        <Text style={styles.stateText}>
          Sign in with an authorised administrator account to manage opportunities.
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.replace(user ? '/(tabs)/profile' : '/login')}
          style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
          <Text style={styles.primaryButtonText}>{user ? 'Return to profile' : 'Log in'}</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <View style={styles.screen}>
        <View style={styles.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to profile"
            onPress={() => router.back()}
            style={styles.backButton}>
            <Text style={styles.backText}>‹</Text>
          </Pressable>
          <View style={styles.headerCopy}>
            <Text style={styles.eyebrow}>ADMINISTRATION</Text>
            <Text style={styles.title}>Manage opportunities</Text>
          </View>
          {!form ? (
            <Pressable
              accessibilityRole="button"
              onPress={startCreate}
              style={({ pressed }) => [styles.addButton, pressed && styles.pressed]}>
              <Text style={styles.addButtonText}>+ Add</Text>
            </Pressable>
          ) : null}
        </View>

        {actionSuccess ? (
          <Text accessibilityLiveRegion="polite" style={styles.successText}>
            {actionSuccess}
          </Text>
        ) : null}
        {actionError ? (
          <Text accessibilityLiveRegion="polite" style={styles.error}>{actionError}</Text>
        ) : null}

        {form ? (
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.formContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}>
            <View style={styles.formHeading}>
              <Text style={styles.formTitle}>{editingId ? 'Edit listing' : 'Create a draft'}</Text>
              <Text style={styles.stateText}>
                New listings are saved as drafts. Publish only verified opportunities.
              </Text>
            </View>
            <FormInput label="Title" value={form.title} onChangeText={(value) => updateForm('title', value)} />
            <FormInput label="Description" value={form.description} onChangeText={(value) => updateForm('description', value)} multiline />
            <Text style={styles.inputLabel}>Category</Text>
            <View style={styles.chipRow}>
              {categories.map((category) => (
                <ChoiceChip
                  key={category}
                  label={category}
                  selected={form.category === category}
                  onPress={() => updateForm('category', category)}
                />
              ))}
            </View>
            <FormInput label="Organisation" value={form.organisation} onChangeText={(value) => updateForm('organisation', value)} />
            <FormInput label="Organisation ID (optional UUID)" value={form.organizationId} onChangeText={(value) => updateForm('organizationId', value)} />
            <FormInput label="Location" value={form.location} onChangeText={(value) => updateForm('location', value)} />
            <FormInput label="Opening date (YYYY-MM-DD, optional)" value={form.openingDate} onChangeText={(value) => updateForm('openingDate', value)} />
            <FormInput label="Closing date (YYYY-MM-DD)" value={form.closingDate} onChangeText={(value) => updateForm('closingDate', value)} />
            <FormInput label="Requirements (one per line)" value={form.requirements} onChangeText={(value) => updateForm('requirements', value)} multiline />
            <FormInput label="Education requirements (one per line)" value={form.educationRequirements} onChangeText={(value) => updateForm('educationRequirements', value)} multiline />
            <FormInput label="Skills requirements (one per line)" value={form.skillsRequirements} onChangeText={(value) => updateForm('skillsRequirements', value)} multiline />
            <FormInput label="Funding benefits (optional)" value={form.fundingBenefits} onChangeText={(value) => updateForm('fundingBenefits', value)} multiline />
            <FormInput label="Application instructions (optional)" value={form.applicationInstructions} onChangeText={(value) => updateForm('applicationInstructions', value)} multiline />
            <FormInput
              label="Official application URL (HTTPS)"
              value={form.officialApplicationUrl}
              onChangeText={(value) => updateForm('officialApplicationUrl', value)}
              autoCapitalize="none"
              error={officialApplicationUrlError ?? undefined}
            />
            <FormInput label="Source name (optional)" value={form.sourceName} onChangeText={(value) => updateForm('sourceName', value)} />
            <FormInput label="Source URL (HTTPS, optional)" value={form.sourceUrl} onChangeText={(value) => updateForm('sourceUrl', value)} autoCapitalize="none" />
            <FormInput label="Advert URL (HTTPS, optional)" value={form.advertUrl} onChangeText={(value) => updateForm('advertUrl', value)} autoCapitalize="none" />
            {editingId ? (
              <>
                <Text style={styles.inputLabel}>Listing status</Text>
                <View style={styles.chipRow}>
                  {(['draft', 'published', 'closed'] as const).map((status) => (
                    <ChoiceChip
                      key={status}
                      label={statusLabel(status)}
                      selected={form.status === status}
                      onPress={() => updateForm('status', status)}
                    />
                  ))}
                </View>
              </>
            ) : null}
            <View style={styles.formActions}>
              <Pressable
                accessibilityRole="button"
                disabled={isSaving}
                onPress={() => {
                  setForm(null);
                  setEditingId(null);
                  setActionError(null);
                }}
                style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}>
                <Text style={styles.secondaryButtonText}>Cancel</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={isSaving}
                onPress={() => void saveForm()}
                style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
                {isSaving
                  ? <ActivityIndicator color={AgriColors.paper} />
                  : <Text style={styles.primaryButtonText}>
                    {editingId
                      ? 'Save changes'
                      : 'Save draft'}
                  </Text>}
              </Pressable>
            </View>
            <View style={styles.bottomSpace} />
          </ScrollView>
        ) : isLoading ? (
          <View style={styles.centered}>
            <ActivityIndicator color={AgriColors.success} />
            <Text style={styles.stateText}>Loading listings…</Text>
          </View>
        ) : loadError ? (
          <View style={styles.centered}>
            <Text style={styles.stateText}>{loadError}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setIsLoading(true);
                setLoadError(null);
                setReloadKey((value) => value + 1);
              }}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
              <Text style={styles.primaryButtonText}>Try again</Text>
            </Pressable>
          </View>
        ) : (
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}>
            <TextInput
              accessibilityLabel="Search opportunities"
              onChangeText={(value) => {
                setLoadError(null);
                setSearch(value);
              }}
              placeholder="Search opportunities"
              placeholderTextColor={AgriColors.muted}
              returnKeyType="search"
              style={styles.searchInput}
              value={search}
            />
            <View style={styles.countRow}>
              <CountChip label="Drafts" value={groupedCounts.draft} />
              <CountChip label="Published" value={groupedCounts.published} />
              <CountChip label="Archived" value={groupedCounts.closed} />
            </View>
            {items.length === 0 ? (
              <View style={styles.emptyCard}>
                <Text style={styles.formTitle}>No listings yet</Text>
                <Text style={styles.stateText}>Create a draft, check its details, then publish it when ready.</Text>
              </View>
            ) : items.map((opportunity) => (
              <View key={opportunity.id} style={styles.listingCard}>
                <View style={styles.listingTop}>
                  <View style={styles.listingCopy}>
                    <Text style={styles.category}>{opportunity.category.toUpperCase()}</Text>
                    <Text style={styles.listingTitle}>{opportunity.title}</Text>
                    <Text style={styles.listingMeta}>
                      {opportunity.organisation} · {opportunity.location}
                    </Text>
                  </View>
                  <Text style={[
                    styles.status,
                    opportunity.status === 'published' ? styles.publishedStatus
                      : opportunity.status === 'closed' ? styles.closedStatus : styles.draftStatus,
                  ]}>
                    {statusLabel(opportunity.status)}
                  </Text>
                </View>
                <Text style={styles.closingDate}>Closes {opportunity.closingDate}</Text>
                <View style={styles.listingActions}>
                  <ActionButton label="Edit" onPress={() => startEdit(opportunity)} />
                  {opportunity.status === 'draft' || opportunity.status === 'closed' ? (
                    <ActionButton
                      label="Publish"
                      disabled={busyId === opportunity.id}
                      onPress={() => void changeStatus(opportunity, 'published')}
                      primary
                    />
                  ) : (
                    <ActionButton
                      label="Unpublish"
                      disabled={busyId === opportunity.id}
                      onPress={() => void changeStatus(opportunity, 'draft')}
                    />
                  )}
                  {opportunity.status !== 'closed' ? (
                    <ActionButton
                      label="Archive"
                      disabled={busyId === opportunity.id}
                      onPress={() => void changeStatus(opportunity, 'closed')}
                    />
                  ) : null}
                  {opportunity.status === 'draft' || opportunity.status === 'closed' ? (
                    <ActionButton
                      label="Delete"
                      danger
                      disabled={busyId === opportunity.id}
                      onPress={() => {
                        setDeleteError(null);
                        setDeleteCandidate(opportunity);
                      }}
                    />
                  ) : null}
                  {busyId === opportunity.id ? (
                    <ActivityIndicator size="small" color={AgriColors.success} />
                  ) : null}
                </View>
              </View>
            ))}
            {items.length >= 100 ? (
              <Text style={styles.listNote}>Showing the first 100 listings.</Text>
            ) : null}
            <View style={styles.bottomSpace} />
          </ScrollView>
        )}
        <Modal
          visible={deleteCandidate !== null}
          transparent
          animationType="fade"
          onRequestClose={cancelDelete}>
          <View style={styles.modalBackdrop}>
            <View accessibilityViewIsModal style={styles.confirmDialog}>
              <Text style={styles.confirmTitle}>Delete opportunity?</Text>
              <Text style={styles.confirmMessage}>
                Permanently delete &quot;{deleteCandidate?.title}&quot;. This cannot be undone. Deletion
                will be blocked if this opportunity has application history, saved records,
                notifications, or discovery review records.
              </Text>
              {deleteError ? (
                <Text accessibilityLiveRegion="assertive" style={styles.error}>
                  {deleteError}
                </Text>
              ) : null}
              <View style={styles.confirmActions}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Cancel deletion"
                  disabled={Boolean(deleteCandidate && busyId === deleteCandidate.id)}
                  onPress={cancelDelete}
                  style={({ pressed }) => [
                    styles.secondaryButton,
                    pressed && styles.pressed,
                    deleteCandidate && busyId === deleteCandidate.id && styles.disabledButton,
                  ]}>
                  <Text style={styles.secondaryButtonText}>Cancel</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Delete permanently"
                  disabled={busyId !== null}
                  onPress={() => void deleteEligibleOpportunity()}
                  style={({ pressed }) => [
                    styles.deleteConfirmButton,
                    pressed && styles.pressed,
                    busyId !== null && styles.disabledButton,
                  ]}>
                  {deleteCandidate && busyId === deleteCandidate.id ? (
                    <ActivityIndicator color={AgriColors.paper} />
                  ) : (
                    <Text style={styles.deleteConfirmText}>Delete permanently</Text>
                  )}
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>
      </View>
    </SafeAreaView>
  );
}

function FormInput({
  label,
  multiline = false,
  error,
  ...props
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  multiline?: boolean;
  autoCapitalize?: 'none' | 'sentences';
  keyboardType?: 'number-pad';
  error?: string;
}) {
  return (
    <View style={styles.inputGroup}>
      <Text style={styles.inputLabel}>{label}</Text>
      <TextInput
        {...props}
        accessibilityLabel={label}
        multiline={multiline}
        placeholderTextColor={AgriColors.muted}
        style={[styles.input, multiline && styles.multilineInput]}
      />
      {error ? (
        <Text accessibilityLiveRegion="polite" style={styles.fieldError}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

function ChoiceChip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.choiceChip,
        selected && styles.choiceChipSelected,
        pressed && styles.pressed,
      ]}>
      <Text style={[styles.choiceText, selected && styles.choiceTextSelected]}>{label}</Text>
    </Pressable>
  );
}

function CountChip({ label, value }: { label: string; value: number }) {
  return (
    <View style={styles.countChip}>
      <Text style={styles.countValue}>{value}</Text>
      <Text style={styles.countLabel}>{label}</Text>
    </View>
  );
}

function ActionButton({
  label,
  onPress,
  disabled = false,
  primary = false,
  danger = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
  danger?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.actionButton,
        primary && styles.actionButtonPrimary,
        danger && styles.actionButtonDanger,
        disabled && styles.disabledButton,
        pressed && styles.pressed,
      ]}>
      <Text style={[
        styles.actionText,
        primary && styles.actionTextPrimary,
        danger && styles.actionTextDanger,
      ]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: AgriColors.canvas },
  screen: { flex: 1, width: '100%', maxWidth: 820, alignSelf: 'center' },
  header: {
    minHeight: 82,
    paddingHorizontal: 18,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: AgriColors.canvas,
  },
  backButton: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AgriColors.paper,
  },
  backText: { color: AgriColors.text, fontSize: 28, lineHeight: 30 },
  headerCopy: { flex: 1 },
  eyebrow: { color: AgriColors.muted, fontSize: 9, fontWeight: '800', letterSpacing: 1 },
  title: { color: AgriColors.text, fontSize: 18, fontWeight: '800' },
  addButton: {
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderRadius: 11,
    backgroundColor: AgriColors.paper,
  },
  addButtonText: { color: AgriColors.forestDeep, fontSize: 11, fontWeight: '800' },
  scroll: { flex: 1 },
  listContent: { paddingHorizontal: 18, paddingBottom: 24 },
  formContent: { paddingHorizontal: 18, paddingBottom: 24 },
  searchInput: {
    minHeight: 42,
    marginBottom: 12,
    paddingHorizontal: 11,
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 10,
    color: AgriColors.text,
    backgroundColor: AgriColors.paper,
    fontSize: 11,
  },
  countRow: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  countChip: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 12,
    backgroundColor: AgriColors.paper,
  },
  countValue: { color: AgriColors.forest, fontSize: 16, fontWeight: '800' },
  countLabel: { color: AgriColors.muted, fontSize: 9, fontWeight: '700' },
  listingCard: {
    padding: 14,
    marginBottom: 10,
    borderRadius: 14,
    backgroundColor: AgriColors.paper,
    borderWidth: 1,
    borderColor: AgriColors.border,
  },
  listingTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  listingCopy: { flex: 1, minWidth: 0 },
  category: { color: AgriColors.success, fontSize: 9, fontWeight: '800', letterSpacing: 0.6 },
  listingTitle: { marginTop: 4, color: AgriColors.text, fontSize: 13, fontWeight: '800' },
  listingMeta: { marginTop: 3, color: AgriColors.muted, fontSize: 10 },
  status: { paddingHorizontal: 8, paddingVertical: 5, borderRadius: 9, fontSize: 9, fontWeight: '800' },
  draftStatus: { color: AgriColors.darkBrown, backgroundColor: AgriColors.harvest },
  publishedStatus: { color: AgriColors.sand, backgroundColor: AgriColors.olive },
  closedStatus: { color: AgriColors.darkBrown, backgroundColor: AgriColors.paper },
  closingDate: {
    alignSelf: 'flex-start',
    marginTop: 9,
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 7,
    overflow: 'hidden',
    color: AgriColors.sand,
    fontSize: 9,
    fontWeight: '800',
    backgroundColor: AgriColors.olive,
  },
  listingActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 12, alignItems: 'center' },
  actionButton: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 9, backgroundColor: '#EAF3F5' },
  actionButtonPrimary: { backgroundColor: AgriColors.forest },
  actionButtonDanger: { backgroundColor: '#E3F0F2' },
  actionText: { color: AgriColors.forest, fontSize: 9, fontWeight: '800' },
  actionTextPrimary: { color: AgriColors.paper },
  actionTextDanger: { color: '#172024' },
  formHeading: { marginBottom: 14 },
  formTitle: { color: AgriColors.text, fontSize: 15, fontWeight: '800' },
  stateText: { marginTop: 5, color: AgriColors.muted, fontSize: 11, lineHeight: 16 },
  inputGroup: { marginBottom: 11 },
  inputLabel: { marginBottom: 5, color: AgriColors.text, fontSize: 10, fontWeight: '700' },
  fieldError: { marginTop: 5, color: '#172024', fontSize: 10 },
  input: {
    minHeight: 42,
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 10,
    color: AgriColors.text,
    backgroundColor: AgriColors.paper,
    fontSize: 11,
  },
  multilineInput: { minHeight: 76, textAlignVertical: 'top' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginBottom: 12 },
  choiceChip: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, backgroundColor: '#EAF3F5' },
  choiceChipSelected: { backgroundColor: AgriColors.olive },
  choiceText: { color: AgriColors.text, fontSize: 9, fontWeight: '700' },
  choiceTextSelected: { color: AgriColors.paper },
  successText: { color: AgriColors.success, fontSize: 10, lineHeight: 15, marginVertical: 6 },
  formActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 9, marginTop: 10 },
  primaryButton: {
    minHeight: 40,
    minWidth: 95,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AgriColors.forest,
  },
  primaryButtonText: { color: AgriColors.paper, fontSize: 10, fontWeight: '800' },
  secondaryButton: { minHeight: 40, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10, justifyContent: 'center', backgroundColor: '#EAF3F5' },
  secondaryButtonText: { color: AgriColors.forest, fontSize: 10, fontWeight: '800' },
  error: { marginHorizontal: 18, marginBottom: 8, color: '#172024', fontSize: 10 },
  centered: { flex: 1, padding: 24, alignItems: 'center', justifyContent: 'center', gap: 9, backgroundColor: AgriColors.canvas },
  emptyCard: { padding: 18, borderRadius: 14, backgroundColor: AgriColors.paper },
  listNote: { marginTop: 7, color: AgriColors.muted, fontSize: 9, textAlign: 'center' },
  bottomSpace: { height: 26 },
  disabledButton: { opacity: 0.55 },
  modalBackdrop: {
    flex: 1,
    padding: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
  },
  confirmDialog: {
    width: '100%',
    maxWidth: 420,
    padding: 20,
    borderRadius: 16,
    backgroundColor: AgriColors.paper,
  },
  confirmTitle: { color: AgriColors.text, fontSize: 16, fontWeight: '800' },
  confirmMessage: { marginTop: 10, color: AgriColors.muted, fontSize: 11, lineHeight: 17 },
  confirmActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 9, marginTop: 18 },
  deleteConfirmButton: {
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#172024',
  },
  deleteConfirmText: { color: AgriColors.paper, fontSize: 10, fontWeight: '800' },
  pressed: { opacity: 0.72 },
});
