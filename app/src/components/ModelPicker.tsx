import { useMemo } from "react";
import { Alert, FlatList, Pressable, Text, TextInput, View } from "react-native";
import { Button, ui } from "./UI";
import { colors } from "../theme";
import { filterModels, sameModel, type ModelChoice } from "./selections";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useModelFavourites, toggleModelFavourite, modelFavouriteKey } from "../modelFavourites";
import { favouritesFirst } from "./modelFavouriteCore";
export type LoadState = "loading" | "error" | "ready";
export function ModelPicker({
  options,
  selected,
  onSelect,
  query,
  onQuery,
  state,
  retry,
  defaultLabel,
  allowDefault = false,
  maxHeight = 180,
}: {
  options: ModelChoice[];
  selected: ModelChoice | null;
  onSelect: (value: ModelChoice | null) => void;
  query: string;
  onQuery: (value: string) => void;
  state: LoadState;
  retry: () => void;
  defaultLabel: string;
  allowDefault?: boolean;
  maxHeight?: number;
}) {
  const favourites = useModelFavourites();
  const favouriteSet = useMemo(() => new Set(favourites), [favourites]);
  const filtered = useMemo(
    () => favouritesFirst(filterModels(options, query), favourites),
    [options, query, favourites],
  );
  return (
    <View style={{ gap: 8 }}>
      <Text style={ui.label}>Model</Text>
      <Text style={ui.muted}>Star your favourites to keep them at the top.</Text>
      <Text style={ui.muted}>
        Selected:{" "}
        {selected
          ? `${selected.model} · ${selected.providerName}`
          : allowDefault
            ? defaultLabel
            : "Choose a configured model"}
      </Text>
      <TextInput
        accessibilityLabel="Search configured models"
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="Search configured models"
        placeholderTextColor={colors.muted}
        value={query}
        onChangeText={onQuery}
        style={ui.input}
      />
      {allowDefault && (
        <Pressable
          accessibilityRole="radio"
          accessibilityLabel={defaultLabel}
          accessibilityState={{ checked: selected === null }}
          onPress={() => onSelect(null)}
          style={{ minHeight: 48, justifyContent: "center" }}
        >
          <Text style={{ color: colors.accent }}>
            {selected === null ? "✓ " : ""}
            {defaultLabel}
          </Text>
        </Pressable>
      )}
      {state === "loading" ? (
        <Text style={ui.muted}>Loading configured models…</Text>
      ) : state === "error" ? (
        <View style={{ gap: 6 }}>
          <Text style={{ color: colors.warning }}>Could not load configured models.</Text>
          <Button label="Retry models" secondary onPress={retry} />
        </View>
      ) : !options.length ? (
        <Text style={ui.muted}>
          No configured models available.{" "}
          {allowDefault ? "You can use the gateway default." : "Check the gateway configuration."}
        </Text>
      ) : !filtered.length ? (
        <Text style={ui.muted}>No configured models match your search.</Text>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={modelFavouriteKey}
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
          style={{ maxHeight }}
          renderItem={({ item: option }) => {
            const key = modelFavouriteKey(option);
            const isFavourite = favouriteSet.has(key);
            const isSelected = sameModel(selected, option);
            const about = [option.providerName, option.provider, option.reason]
              .filter(Boolean)
              .join(" · ");
            return (
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <Pressable
                  accessibilityRole="radio"
                  accessibilityLabel={`${option.model}. ${about}`}
                  accessibilityState={{
                    checked: isSelected,
                    disabled: option.disabled,
                  }}
                  disabled={option.disabled}
                  onPress={() => onSelect(option)}
                  style={{
                    flex: 1,
                    minHeight: 56,
                    paddingVertical: 8,
                    borderBottomWidth: 1,
                    borderColor: colors.border,
                  }}
                >
                  <Text style={{ color: colors.text }}>
                    {isSelected ? "✓ " : ""}
                    {option.model}
                  </Text>
                  <Text style={ui.muted}>{about}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${isFavourite ? "Remove" : "Add"} ${option.model} ${isFavourite ? "from" : "to"} favourites`}
                  accessibilityState={{ selected: isFavourite }}
                  onPress={() => {
                    try {
                      toggleModelFavourite(option);
                    } catch {
                      Alert.alert("Could not save favourite", "Please try again.");
                    }
                  }}
                  style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}
                >
                  <Ionicons
                    name={isFavourite ? "star" : "star-outline"}
                    size={22}
                    color={colors.accent}
                  />
                </Pressable>
              </View>
            );
          }}
        />
      )}
    </View>
  );
}
