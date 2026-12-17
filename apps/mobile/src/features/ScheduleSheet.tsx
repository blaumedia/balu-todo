import { addDaysISO, dowISO, todayLocalISO, type IsoDate } from '@balu/domain';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { BottomSheet } from '../components/BottomSheet';
import { Icon, type IconName } from '../components/Icon';
import { Title } from '../components/Title';
import { useMyRole, useWritable } from '../hooks/use-my-role';
import { scheduleTask } from '../lib/actions';
import { useT, type TranslationKey } from '../i18n';
import { shouldCloseWriteSheet } from '../lib/role';
import { schedulePickerOpen } from '../lib/schedule';
import { useApp } from '../store/app';
import { useTheme } from '../theme/ThemeProvider';
import { font, hit, space } from '../theme/tokens';

function dateToIso(d: Date): IsoDate {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function ScheduleSheet() {
  const theme = useTheme();
  const { t } = useT();
  const taskId = useApp((s) => s.scheduleTaskId);
  const close = useApp((s) => s.closeSchedule);
  const writable = useWritable();
  const role = useMyRole();
  // The task the date picker was opened for, not a boolean: a stale `true`
  // survived backdrop/drag/back/role-drop closes and popped the picker (the
  // Android dialog, the iOS compact field) on the next open.
  // The seed date is frozen at open: the Android wrapper re-opens (and so resets)
  // an open dialog whenever `value` or `onChange` changes, and this component
  // re-renders on every sync tick. Same approach as DateField.
  const [pickerFor, setPickerFor] = useState<{ id: string; seed: Date } | null>(null);
  const showPicker = schedulePickerOpen(pickerFor?.id ?? null, taskId);
  if (taskId == null && pickerFor !== null) setPickerFor(null);

  // The role can drop while the sheet is open; close and clear the target so it
  // cannot pop up again by itself later.
  useEffect(() => {
    if (taskId != null && shouldCloseWriteSheet(role)) close();
  }, [taskId, role, close]);

  const today = todayLocalISO();
  const dow = dowISO(today); // 0 Sun … 6 Sat
  const daysToSat = (6 - dow + 7) % 7;
  const weekend = addDaysISO(today, daysToSat);
  const daysToMon = ((1 - dow + 7) % 7) || 7;
  const nextWeek = addDaysISO(today, daysToMon);

  const apply = (fn: () => void) => {
    fn();
    close();
  };

  const options: { key: TranslationKey; icon: IconName; run: () => void; tint?: string }[] = [
    { key: 'schedule.today', icon: 'star', run: () => taskId && scheduleTask(taskId, { start_date: today, evening: false }), tint: theme.accent },
    { key: 'schedule.evening', icon: 'sunset', run: () => taskId && scheduleTask(taskId, { start_date: today, evening: true }) },
    { key: 'schedule.tomorrow', icon: 'calendar', run: () => taskId && scheduleTask(taskId, { start_date: addDaysISO(today, 1), evening: false }) },
    { key: 'schedule.weekend', icon: 'calendar-days', run: () => taskId && scheduleTask(taskId, { start_date: weekend, evening: false }) },
    { key: 'schedule.nextWeek', icon: 'calendar-days', run: () => taskId && scheduleTask(taskId, { start_date: nextWeek, evening: false }) },
    { key: 'schedule.someday', icon: 'archive', run: () => taskId && scheduleTask(taskId, { someday: true }) },
  ];

  // Stable identity (see the seed note above); reads the live task via a ref.
  const latest = useRef({ taskId, close });
  useLayoutEffect(() => {
    latest.current = { taskId, close };
  });
  const onPickerChange = useCallback((e: DateTimePickerEvent, d?: Date) => {
    setPickerFor(null);
    const cur = latest.current;
    if (e.type === 'set' && d && cur.taskId) {
      scheduleTask(cur.taskId, { start_date: dateToIso(d), evening: false });
      cur.close();
    }
  }, []);

  return (
    // Every option mutates; never shown to read-only members (same gate as ProjectActionsSheet).
    <BottomSheet visible={taskId != null && writable} onClose={close}>
      <Title>{t('schedule.title')}</Title>
      <View style={styles.list}>
        {options.map((o) => (
          <Pressable
            key={o.key}
            onPress={() => apply(o.run)}
            style={({ pressed }) => [styles.opt, pressed && { backgroundColor: theme.accentWash }]}
          >
            <Icon name={o.icon} size={20} color={o.tint ?? theme.textSecondary} strokeWidth={2} />
            <Text style={[styles.optLabel, { color: theme.textPrimary }]}>{t(o.key)}</Text>
          </Pressable>
        ))}
        <Pressable
          onPress={() => taskId && setPickerFor({ id: taskId, seed: new Date() })}
          style={({ pressed }) => [styles.opt, pressed && { backgroundColor: theme.accentWash }]}
        >
          <Icon name="calendar-days" size={20} color={theme.textSecondary} strokeWidth={2} />
          <Text style={[styles.optLabel, { color: theme.textPrimary }]}>{t('schedule.pickDate')}</Text>
        </Pressable>
        <Pressable
          onPress={() => apply(() => taskId && scheduleTask(taskId, { start_date: null, evening: false }))}
          style={({ pressed }) => [styles.opt, pressed && { backgroundColor: theme.accentWash }]}
        >
          <Icon name="x" size={20} color={theme.textTertiary} strokeWidth={2} />
          <Text style={[styles.optLabel, { color: theme.textSecondary }]}>{t('schedule.clear')}</Text>
        </Pressable>
      </View>
      {showPicker && pickerFor ? (
        <DateTimePicker
          value={pickerFor.seed}
          mode="date"
          display="default"
          positiveButton={{ label: t('common.ok') }}
          negativeButton={{ label: t('common.cancel') }}
          onChange={onPickerChange}
        />
      ) : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  list: { paddingTop: space.s2 },
  opt: { minHeight: hit, flexDirection: 'row', alignItems: 'center', gap: space.s4, paddingVertical: space.s3, paddingHorizontal: space.s1, borderRadius: 8 },
  optLabel: { fontSize: font.body },
});
