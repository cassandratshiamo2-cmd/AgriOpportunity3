import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AgriColors } from '@/constants/agrio-design';
import { yearOfStudyOptions } from '@/services/profile-customization';

export function YearOfStudySelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <View style={styles.group}>
      <Text style={styles.label}>Year of study</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Year of study"
        accessibilityState={{ expanded: isOpen }}
        onPress={() => setIsOpen((open) => !open)}
        style={styles.select}>
        <Text style={styles.value}>{value}</Text>
        <Text style={styles.chevron}>⌄</Text>
      </Pressable>
      {isOpen ? (
        <View style={styles.options}>
          {yearOfStudyOptions.map((option) => (
            <Pressable
              key={option}
              accessibilityRole="button"
              accessibilityLabel={option}
              accessibilityState={{ selected: option === value }}
              onPress={() => {
                onChange(option);
                setIsOpen(false);
              }}
              style={({ pressed }) => [styles.option, pressed && styles.pressed]}>
              <Text style={[styles.optionText, option === value && styles.selectedOptionText]}>
                {option}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  group: {
    gap: 7,
  },
  label: {
    color: AgriColors.text,
    fontSize: 12,
    fontWeight: '700',
  },
  select: {
    minHeight: 46,
    paddingHorizontal: 13,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: AgriColors.border,
    backgroundColor: AgriColors.paper,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  value: {
    color: AgriColors.text,
    fontSize: 12,
  },
  chevron: {
    color: AgriColors.text,
    fontSize: 18,
    lineHeight: 20,
  },
  options: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: AgriColors.border,
    backgroundColor: AgriColors.paper,
    overflow: 'hidden',
  },
  option: {
    minHeight: 40,
    paddingHorizontal: 13,
    justifyContent: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: AgriColors.border,
  },
  optionText: {
    color: AgriColors.text,
    fontSize: 12,
  },
  selectedOptionText: {
    color: AgriColors.forest,
    fontWeight: '700',
  },
  pressed: {
    backgroundColor: AgriColors.canvas,
  },
});
