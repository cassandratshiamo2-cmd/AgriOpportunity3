import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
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
import type { Opportunity } from '@/components/opportunity-card';
import { navigateBackOrFallback } from '@/services/navigation-history';
import {
  appendChecklistItem,
  getChecklistProgress,
  removeChecklistItem,
  toggleChecklistItem,
  type ChecklistItem,
} from '@/services/application-checklist';

const statuses = [
  'Interested',
  'Preparing',
  'Applied',
  'Interview',
  'Successful',
  'Unsuccessful',
] as const;

type ApplicationStatus = (typeof statuses)[number];
type Application = {
  id: string;
  status: ApplicationStatus;
  applicationDate: string | null;
  notes: string | null;
};
type ApplicationEntry = {
  application: Application;
  opportunity: Opportunity;
  checklist: ChecklistItem[];
};
type ApplicationRequest =
  | { ownerId: string; status: 'ready'; items: ApplicationEntry[] }
  | { ownerId: string; status: 'error'; error: string };

function isUnauthorized(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'status' in error &&
    error.status === 401;
}

export default function ApplicationsScreen() {
  const router = useRouter();
  const { applicationId: focusedApplicationId } =
    useLocalSearchParams<{ applicationId?: string }>();
  const { user, isLoading: isAuthLoading } = useAuth();
  const [request, setRequest] = useState<ApplicationRequest | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [busyApplicationId, setBusyApplicationId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!user) return () => { active = false; };

    void authenticatedApiRequest<{ items: ApplicationEntry[] }>('/applications')
      .then(({ items }) => {
        if (active) setRequest({ ownerId: user.id, status: 'ready', items });
      })
      .catch((error: unknown) => {
        if (!active) return;
        setRequest({
          ownerId: user.id,
          status: 'error',
          error: isUnauthorized(error)
            ? 'Your session has expired. Sign in again to view your tracker.'
            : error instanceof Error ? error.message : 'Unable to load your tracker.',
        });
      });

    return () => {
      active = false;
    };
  }, [reloadKey, user]);

  const currentRequest = user && request?.ownerId === user.id ? request : null;
  const items = currentRequest?.status === 'ready' ? currentRequest.items : [];
  const focusedEntry = focusedApplicationId
    ? items.find((entry) => entry.application.id === focusedApplicationId)
    : undefined;
  const displayItems = focusedEntry
    ? [focusedEntry, ...items.filter(
      (entry) => entry.application.id !== focusedApplicationId,
    )]
    : items;
  const isLoading = isAuthLoading || Boolean(user && !currentRequest);
  const isError = currentRequest?.status === 'error';

  function updateEntry(applicationId: string, update: (entry: ApplicationEntry) => ApplicationEntry) {
    setRequest((current) => current && current.status === 'ready'
      ? {
        ...current,
        items: current.items.map((entry) =>
          entry.application.id === applicationId ? update(entry) : entry),
      }
      : current);
  }

  async function changeStatus(applicationId: string, status: ApplicationStatus) {
    setBusyApplicationId(applicationId);
    setActionError(null);
    try {
      const { application } = await authenticatedApiRequest<{ application: Application }>(
        `/applications/${encodeURIComponent(applicationId)}`,
        { method: 'PATCH', body: JSON.stringify({ status }) },
      );
      updateEntry(applicationId, (entry) => ({ ...entry, application }));
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to update tracker status.');
    } finally {
      setBusyApplicationId(null);
    }
  }

  async function deleteEntry(applicationId: string): Promise<boolean> {
    setBusyApplicationId(applicationId);
    setActionError(null);
    try {
      await authenticatedApiRequest<void>(
        `/applications/${encodeURIComponent(applicationId)}`,
        { method: 'DELETE' },
      );
      setRequest((current) => current && current.status === 'ready'
        ? { ...current, items: current.items.filter(
          (entry) => entry.application.id !== applicationId,
        ) }
        : current);
      return true;
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to remove this tracker entry.');
      return false;
    } finally {
      setBusyApplicationId(null);
    }
  }

  async function saveChecklist(applicationId: string, checklist: ChecklistItem[]) {
    setBusyApplicationId(applicationId);
    setActionError(null);
    try {
      const { items: savedChecklist } = await authenticatedApiRequest<{
        items: ChecklistItem[];
      }>(`/applications/${encodeURIComponent(applicationId)}/checklist`, {
        method: 'PUT',
        body: JSON.stringify(checklist.map(({ taskTitle, isCompleted }) => ({
          taskTitle,
          isCompleted,
        }))),
      });
      updateEntry(applicationId, (entry) => ({ ...entry, checklist: savedChecklist }));
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to save the checklist.');
      throw error;
    } finally {
      setBusyApplicationId(null);
    }
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <View style={styles.screen}>
        <View style={styles.header}>
          <View style={styles.headerRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Go back"
              onPress={() => navigateBackOrFallback(
                router.canGoBack(),
                () => router.back(),
                () => router.replace('/(tabs)/home'),
              )}
              style={styles.backButton}>
              <Text style={styles.backText}>‹</Text>
            </Pressable>
            <Text style={styles.title}>Application tracker</Text>
          </View>
          <Text style={styles.subtitle}>Keep track of your opportunity progress</Text>
        </View>

        {actionError ? (
          <Text accessibilityLiveRegion="polite" style={styles.errorMessage}>
            {actionError}
          </Text>
        ) : null}

        {isLoading ? (
          <View style={styles.centeredState}>
            <ActivityIndicator color={AgriColors.success} />
            <Text style={styles.stateText}>Loading your tracker…</Text>
          </View>
        ) : !user ? (
          <View style={styles.centeredState}>
            <Text style={styles.stateTitle}>Sign in to track opportunities</Text>
            <Text style={styles.stateText}>
              Your application progress is private to your account.
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/login')}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
              <Text style={styles.primaryButtonText}>Log in</Text>
            </Pressable>
          </View>
        ) : isError ? (
          <View style={styles.centeredState}>
            <Text style={styles.stateTitle}>Your tracker is unavailable</Text>
            <Text accessibilityLiveRegion="polite" style={styles.stateText}>
              {currentRequest?.status === 'error' ? currentRequest.error : ''}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setRequest(null);
                setReloadKey((key) => key + 1);
              }}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
              <Text style={styles.primaryButtonText}>Try again</Text>
            </Pressable>
          </View>
        ) : items.length === 0 ? (
          <View style={styles.centeredState}>
            <Text style={styles.stateTitle}>No opportunities in your tracker yet</Text>
            <Text style={styles.stateText}>
              Open an opportunity and add it to your tracker when you want to follow your progress.
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/(tabs)/explore')}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
              <Text style={styles.primaryButtonText}>Explore opportunities</Text>
            </Pressable>
          </View>
        ) : (
          <ScrollView
            style={styles.list}
            contentContainerStyle={styles.listContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}>
            {displayItems.map((entry) => (
              <ApplicationCard
                key={entry.application.id}
                entry={entry}
                isFocused={entry.application.id === focusedApplicationId}
                isBusy={busyApplicationId === entry.application.id}
                onOpen={() => router.push({
                  pathname: '/opportunity/[id]',
                  params: { id: entry.opportunity.id },
                })}
                onStatusChange={(status) =>
                  void changeStatus(entry.application.id, status)}
                onChecklistChange={(checklist) =>
                  saveChecklist(entry.application.id, checklist)}
                onDelete={() => deleteEntry(entry.application.id)}
              />
            ))}
            <Text style={styles.disclaimer}>
              Tracker statuses are your own updates. They do not submit an external application.
            </Text>
          </ScrollView>
        )}
      </View>
    </SafeAreaView>
  );
}

function ApplicationCard({
  entry,
  isFocused,
  isBusy,
  onOpen,
  onStatusChange,
  onChecklistChange,
  onDelete,
}: {
  entry: ApplicationEntry;
  isFocused: boolean;
  isBusy: boolean;
  onOpen: () => void;
  onStatusChange: (status: ApplicationStatus) => void;
  onChecklistChange: (checklist: ChecklistItem[]) => Promise<void>;
  onDelete: () => Promise<boolean>;
}) {
  const [newTask, setNewTask] = useState('');
  const [isAddTaskOpen, setIsAddTaskOpen] = useState(false);
  const [isRemoveOpen, setIsRemoveOpen] = useState(false);
  const [taskError, setTaskError] = useState<string | null>(null);
  const checklistProgress = getChecklistProgress(entry.checklist);

  function closeAddTask() {
    if (isBusy) return;
    setIsAddTaskOpen(false);
    setNewTask('');
    setTaskError(null);
  }

  async function addTask() {
    const taskTitle = newTask.trim();
    if (!taskTitle || isBusy) return;
    setTaskError(null);
    try {
      await onChecklistChange(appendChecklistItem(
        entry.checklist,
        taskTitle,
        `new-${Date.now()}`,
      ));
      setNewTask('');
      setIsAddTaskOpen(false);
    } catch (error) {
      setTaskError(error instanceof Error ? error.message : 'Unable to save the task.');
    }
  }

  return (
    <View style={[styles.card, isFocused && styles.focusedCard]}>
      <Pressable
        accessibilityRole="button"
        onPress={onOpen}
        style={({ pressed }) => [styles.opportunityLink, pressed && styles.pressed]}>
        <Text style={styles.category}>{entry.opportunity.category.toUpperCase()}</Text>
        <Text style={styles.opportunityTitle}>{entry.opportunity.title}</Text>
        <Text style={styles.organisation}>{entry.opportunity.organisation}</Text>
        <Text style={styles.location}>{entry.opportunity.location}</Text>
      </Pressable>

      <Text style={styles.sectionTitle}>Progress</Text>
      <View style={styles.statusList}>
        {statuses.map((status) => {
          const selected = entry.application.status === status;
          return (
            <Pressable
              key={status}
              accessibilityRole="button"
              accessibilityState={{ selected, disabled: isBusy }}
              disabled={isBusy || selected}
              onPress={() => onStatusChange(status)}
              style={({ pressed }) => [
                styles.statusChip,
                selected && styles.statusChipSelected,
                pressed && styles.pressed,
              ]}>
              <Text style={[styles.statusText, selected && styles.statusTextSelected]}>
                {status}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {isBusy ? <ActivityIndicator size="small" color={AgriColors.success} /> : null}

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Preparation checklist</Text>
        <Text style={styles.checklistCount}>
          {checklistProgress.completed}/{checklistProgress.total}
        </Text>
      </View>
      {entry.checklist.map((item) => (
        <View key={item.id} style={styles.checklistItem}>
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: item.isCompleted, disabled: isBusy }}
            disabled={isBusy}
            onPress={() => void onChecklistChange(
              toggleChecklistItem(entry.checklist, item.id),
            ).catch(() => undefined)}
            style={({ pressed }) => [styles.checklistToggle, pressed && styles.pressed]}>
            <View style={[styles.checkbox, item.isCompleted && styles.checkboxSelected]}>
              {item.isCompleted ? <Text style={styles.checkmark}>✓</Text> : null}
            </View>
            <Text style={[styles.checklistText, item.isCompleted && styles.checklistTextDone]}>
              {item.taskTitle}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Remove checklist task: ${item.taskTitle}`}
            accessibilityState={{ disabled: isBusy }}
            disabled={isBusy}
            onPress={() => void onChecklistChange(
              removeChecklistItem(entry.checklist, item.id),
            ).catch(() => undefined)}
            style={({ pressed }) => [styles.removeTaskButton, pressed && styles.pressed]}>
            <Text style={styles.removeTaskText}>Remove</Text>
          </Pressable>
        </View>
      ))}
      <View style={styles.addTaskRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Add preparation task"
          accessibilityState={{ disabled: isBusy }}
          disabled={isBusy}
          onPress={() => {
            setTaskError(null);
            setIsAddTaskOpen(true);
          }}
          style={({ pressed }) => [
            styles.addTaskButton,
            isBusy && styles.addTaskButtonDisabled,
            pressed && styles.pressed,
          ]}>
          <Text style={styles.addTaskText}>Add</Text>
        </Pressable>
      </View>
      <View style={styles.removeEntryRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Remove ${entry.opportunity.title} from tracker`}
          accessibilityState={{ disabled: isBusy }}
          disabled={isBusy}
          onPress={() => setIsRemoveOpen(true)}
          style={({ pressed }) => [styles.removeEntryButton, pressed && styles.pressed]}>
          <Text style={styles.removeEntryText}>Remove from tracker</Text>
        </Pressable>
      </View>
      <Modal
        animationType="fade"
        transparent
        visible={isAddTaskOpen}
        onRequestClose={closeAddTask}>
        <View style={styles.taskModalBackdrop}>
          <View style={styles.taskModal}>
            <Text style={styles.taskModalTitle}>Add preparation task</Text>
            <Text style={styles.taskModalDescription}>
              Add a personal reminder for this opportunity.
            </Text>
            <TextInput
              accessibilityLabel="New checklist task"
              editable={!isBusy}
              value={newTask}
              onChangeText={setNewTask}
              onSubmitEditing={() => void addTask()}
              maxLength={250}
              placeholder="For example, update your CV"
              placeholderTextColor={AgriColors.muted}
              returnKeyType="done"
              style={styles.taskModalInput}
            />
            {taskError ? (
              <Text accessibilityLiveRegion="polite" style={styles.taskModalError}>
                {taskError}
              </Text>
            ) : null}
            <View style={styles.taskModalActions}>
              <Pressable
                accessibilityRole="button"
                disabled={isBusy}
                onPress={closeAddTask}
                style={({ pressed }) => [styles.taskModalCancel, pressed && styles.pressed]}>
                <Text style={styles.taskModalCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={!newTask.trim() || isBusy}
                onPress={() => void addTask()}
                style={({ pressed }) => [
                  styles.taskModalSubmit,
                  (!newTask.trim() || isBusy) && styles.addTaskButtonDisabled,
                  pressed && styles.pressed,
                ]}>
                <Text style={styles.taskModalSubmitText}>{isBusy ? 'Saving…' : 'Save task'}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
      <Modal
        animationType="fade"
        transparent
        visible={isRemoveOpen}
        onRequestClose={() => {
          if (!isBusy) setIsRemoveOpen(false);
        }}>
        <View style={styles.taskModalBackdrop}>
          <View style={styles.taskModal}>
            <Text style={styles.taskModalTitle}>Remove from tracker?</Text>
            <Text style={styles.taskModalDescription}>
              This removes your tracker entry and its preparation checklist. The opportunity listing will not be deleted.
            </Text>
            <View style={styles.taskModalActions}>
              <Pressable
                accessibilityRole="button"
                disabled={isBusy}
                onPress={() => setIsRemoveOpen(false)}
                style={({ pressed }) => [styles.taskModalCancel, pressed && styles.pressed]}>
                <Text style={styles.taskModalCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={isBusy}
                onPress={() => {
                  void onDelete().then((removed) => {
                    if (removed) setIsRemoveOpen(false);
                  });
                }}
                style={({ pressed }) => [
                  styles.removeEntryConfirm,
                  isBusy && styles.addTaskButtonDisabled,
                  pressed && styles.pressed,
                ]}>
                <Text style={styles.removeEntryConfirmText}>
                  {isBusy ? 'Removing…' : 'Remove'}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: AgriColors.canvas,
  },
  screen: {
    flex: 1,
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    backgroundColor: AgriColors.canvas,
  },
  header: {
    minHeight: 56,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 14,
    backgroundColor: AgriColors.canvas,
    borderBottomWidth: 1,
    borderBottomColor: AgriColors.border,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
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
  title: {
    flexShrink: 1,
    color: AgriColors.text,
    fontSize: 20,
    fontWeight: '700',
  },
  subtitle: {
    marginTop: 4,
    color: AgriColors.muted,
    fontSize: 12,
  },
  list: {
    flex: 1,
  },
  listContent: {
    padding: 14,
    gap: 12,
    paddingBottom: 28,
  },
  card: {
    padding: 15,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: AgriColors.border,
    backgroundColor: AgriColors.paper,
    gap: 10,
  },
  focusedCard: {
    borderColor: AgriColors.olive,
    borderWidth: 2,
  },
  opportunityLink: {
    paddingBottom: 4,
  },
  category: {
    color: AgriColors.success,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  opportunityTitle: {
    marginTop: 5,
    color: AgriColors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  organisation: {
    marginTop: 4,
    color: AgriColors.text,
    fontSize: 12,
  },
  location: {
    marginTop: 3,
    color: AgriColors.muted,
    fontSize: 11,
  },
  sectionTitle: {
    color: AgriColors.text,
    fontSize: 12,
    fontWeight: '700',
  },
  statusList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  statusChip: {
    minHeight: 30,
    paddingHorizontal: 10,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: AgriColors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusChipSelected: {
    backgroundColor: AgriColors.olive,
    borderColor: AgriColors.olive,
  },
  statusText: {
    color: AgriColors.muted,
    fontSize: 10,
    fontWeight: '600',
  },
  statusTextSelected: {
    color: AgriColors.paper,
  },
  sectionHeader: {
    marginTop: 3,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  checklistCount: {
    color: AgriColors.muted,
    fontSize: 10,
  },
  checklistItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  checklistToggle: {
    minHeight: 35,
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  checkbox: {
    width: 18,
    height: 18,
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxSelected: {
    backgroundColor: AgriColors.success,
    borderColor: AgriColors.success,
  },
  checkmark: {
    color: AgriColors.paper,
    fontSize: 12,
    fontWeight: '700',
  },
  checklistText: {
    flex: 1,
    color: AgriColors.text,
    fontSize: 12,
  },
  checklistTextDone: {
    color: AgriColors.muted,
    textDecorationLine: 'line-through',
  },
  addTaskRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  removeEntryRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: AgriColors.border,
    paddingTop: 6,
    alignItems: 'flex-end',
  },
  removeEntryButton: {
    minHeight: 34,
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  removeEntryText: {
    color: '#172024',
    fontSize: 11,
    fontWeight: '700',
  },
  removeEntryConfirm: {
    minHeight: 40,
    minWidth: 84,
    paddingHorizontal: 14,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#172024',
  },
  removeEntryConfirmText: {
    color: AgriColors.paper,
    fontSize: 11,
    fontWeight: '700',
  },
  addTaskButton: {
    minHeight: 38,
    minWidth: 64,
    paddingHorizontal: 14,
    borderRadius: 8,
    backgroundColor: AgriColors.forest,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addTaskButtonDisabled: {
    opacity: 0.45,
  },
  addTaskText: {
    color: AgriColors.paper,
    fontSize: 11,
    fontWeight: '700',
  },
  removeTaskButton: {
    minHeight: 35,
    paddingHorizontal: 8,
    justifyContent: 'center',
  },
  removeTaskText: {
    color: '#172024',
    fontSize: 10,
    fontWeight: '600',
  },
  taskModalBackdrop: {
    flex: 1,
    justifyContent: 'center',
    padding: 20,
    backgroundColor: 'rgba(0, 0, 0, 0.42)',
  },
  taskModal: {
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    padding: 18,
    gap: 12,
    borderRadius: 14,
    backgroundColor: AgriColors.paper,
  },
  taskModalTitle: {
    color: AgriColors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  taskModalDescription: {
    color: AgriColors.muted,
    fontSize: 12,
  },
  taskModalInput: {
    minHeight: 42,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: AgriColors.border,
    borderRadius: 8,
    color: AgriColors.text,
    fontSize: 12,
  },
  taskModalError: {
    color: '#172024',
    fontSize: 11,
  },
  taskModalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
  },
  taskModalCancel: {
    minHeight: 38,
    paddingHorizontal: 14,
    justifyContent: 'center',
  },
  taskModalCancelText: {
    color: AgriColors.muted,
    fontSize: 11,
    fontWeight: '700',
  },
  taskModalSubmit: {
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AgriColors.forest,
  },
  taskModalSubmitText: {
    color: AgriColors.paper,
    fontSize: 11,
    fontWeight: '700',
  },
  centeredState: {
    flex: 1,
    padding: 28,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  stateTitle: {
    color: AgriColors.text,
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  stateText: {
    color: AgriColors.muted,
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
  },
  errorMessage: {
    paddingHorizontal: 16,
    paddingTop: 10,
    color: '#172024',
    fontSize: 12,
  },
  primaryButton: {
    minHeight: 42,
    paddingHorizontal: 17,
    borderRadius: 9,
    backgroundColor: AgriColors.forest,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonText: {
    color: AgriColors.paper,
    fontSize: 12,
    fontWeight: '700',
  },
  disclaimer: {
    color: AgriColors.muted,
    fontSize: 10,
    lineHeight: 15,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.8,
  },
});
