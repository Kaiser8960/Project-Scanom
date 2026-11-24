import { useState, useCallback, useMemo } from "react";
import {
  View, Text, StyleSheet, FlatList, ScrollView,
  ActivityIndicator, TouchableOpacity,
} from "react-native";
import { useRouter, useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { getUserDetections } from "@/services/api";
import type { HistoryDetection } from "@/types";

const RISK_COLORS: Record<string, string> = {
  none: "#4ADE80",
  low: "#4ADE80",
  moderate: "#EAB308",
  high: "#EF4444",
};

type DateFilterKey = "all" | "today" | "7d" | "14d" | "30d";

const DATE_FILTERS: { key: DateFilterKey; label: string }[] = [
  { key: "all",   label: "All" },
  { key: "today", label: "Today" },
  { key: "7d",    label: "Past 7 Days" },
  { key: "14d",   label: "Past 14 Days" },
  { key: "30d",   label: "Past 30 Days" },
];

export default function HistoryScreen() {
  const router = useRouter();
  const [history, setHistory] = useState<HistoryDetection[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeFilter, setActiveFilter] = useState<DateFilterKey>("all");

  useFocusEffect(
    useCallback(() => {
      loadHistory();
    }, [])
  );

  async function loadHistory() {
    try {
      setLoading(true);
      const resp = await getUserDetections(50, 0);
      setHistory(resp.detections);
    } catch {
      // Show empty state if not logged in or offline
    } finally {
      setLoading(false);
    }
  }

  const filteredHistory = useMemo(() => {
    if (activeFilter === "all") return history;

    const now = new Date();
    let cutoffMs: number;

    if (activeFilter === "today") {
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      cutoffMs = startOfToday.getTime();
    } else {
      const days = activeFilter === "7d" ? 7 : activeFilter === "14d" ? 14 : 30;
      cutoffMs = now.getTime() - days * 24 * 60 * 60 * 1000;
    }

    return history.filter((item) => {
      const rawDate = item.created_at ?? item.timestamp;
      if (!rawDate) return false;
      const itemMs = new Date(rawDate).getTime();
      return !Number.isNaN(itemMs) && itemMs >= cutoffMs;
    });
  }, [history, activeFilter]);

  const activeLabel = DATE_FILTERS.find((f) => f.key === activeFilter)?.label ?? "All";

  if (loading && history.length === 0) {
    return (
      <View style={styles.loader}>
        <ActivityIndicator size="large" color="#025f00" />
      </View>
    );
  }

  if (!loading && history.length === 0) {
    return (
      <View style={styles.empty}>
        <Ionicons name="leaf-outline" size={64} color="#025f00" />
        <Text style={styles.emptyTitle}>No Scans Yet</Text>
        <Text style={styles.emptyText}>
          Tap the scan button to detect plant diseases.
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* Date range filter bar */}
      <View style={styles.filterBarWrap}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterScroll}
        >
          {DATE_FILTERS.map((f) => {
            const active = activeFilter === f.key;
            return (
              <TouchableOpacity
                key={f.key}
                style={[styles.filterChip, active && styles.filterChipActive]}
                onPress={() => setActiveFilter(f.key)}
                activeOpacity={0.8}
              >
                <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                  {f.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        <View style={styles.summaryRow}>
          <Text style={styles.summaryText}>
            Showing {filteredHistory.length} {filteredHistory.length === 1 ? "scan" : "scans"}
            {activeFilter !== "all" ? ` · ${activeLabel}` : ""}
          </Text>
          {activeFilter !== "all" && (
            <TouchableOpacity onPress={() => setActiveFilter("all")} activeOpacity={0.7}>
              <Text style={styles.clearText}>Reset</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Filtered scan list or empty filter state */}
      {filteredHistory.length === 0 ? (
        <View style={styles.empty}>
          <Ionicons name="calendar-outline" size={52} color="#9CA3AF" />
          <Text style={styles.emptyTitle}>No Scans Found</Text>
          <Text style={styles.emptyText}>
            You have no recorded scans for {activeLabel.toLowerCase()}.
          </Text>
          <TouchableOpacity
            style={styles.resetBtn}
            onPress={() => setActiveFilter("all")}
            activeOpacity={0.8}
          >
            <Text style={styles.resetBtnText}>Show All Scans</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          style={styles.list}
          data={filteredHistory}
          keyExtractor={(item) => item.id ?? item.detection_id ?? Math.random().toString()}
          contentContainerStyle={{ padding: 16, gap: 12 }}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={styles.card}
              activeOpacity={0.85}
              onPress={() =>
                router.push({
                  pathname: "/result",
                  params: { data: JSON.stringify(item), fromHistory: "true" },
                })
              }
            >
              {/* Left: risk color strip */}
              <View
                style={[styles.strip, { backgroundColor: RISK_COLORS[item.risk_level] ?? "#4ADE80" }]}
              />
              <View style={styles.cardBody}>
                <Text style={styles.cardDisease}>{item.disease_display}</Text>
                <Text style={styles.cardMeta}>
                  {item.plant.charAt(0).toUpperCase() + item.plant.slice(1)}
                  {"  ·  "}
                  <Text style={{ color: RISK_COLORS[item.risk_level] }}>
                    {item.risk_level.charAt(0).toUpperCase() + item.risk_level.slice(1)} Risk
                  </Text>
                </Text>
                <Text style={styles.cardDate}>
                  {new Date(item.created_at ?? item.timestamp).toLocaleDateString("en-PH", {
                    year: "numeric", month: "short", day: "numeric",
                  })}
                </Text>
              </View>
              <View style={styles.cardRight}>
                <Text style={styles.confidence}>
                  {(item.confidence * 100).toFixed(0)}%
                </Text>
                <Ionicons name="chevron-forward" size={16} color="#4B5563" />
              </View>
            </TouchableOpacity>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F9FAFB" },
  filterBarWrap: {
    backgroundColor: "#FFFFFF",
    borderBottomWidth: 1,
    borderBottomColor: "#E5E7EB",
    paddingTop: 12,
    paddingBottom: 10,
  },
  filterScroll: {
    paddingHorizontal: 16,
    gap: 8,
  },
  filterChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    backgroundColor: "#F3F4F6",
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  filterChipActive: {
    backgroundColor: "#1B4A2F",
    borderColor: "#1B4A2F",
  },
  filterChipText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#374151",
  },
  filterChipTextActive: {
    color: "#FFFFFF",
  },
  summaryRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
    marginTop: 10,
  },
  summaryText: {
    fontSize: 12,
    color: "#6B7280",
    fontWeight: "500",
  },
  clearText: {
    fontSize: 12,
    color: "#1B4A2F",
    fontWeight: "700",
  },
  list: { flex: 1, backgroundColor: "#F9FAFB" },
  loader: { flex: 1, backgroundColor: "#FFFFFF", justifyContent: "center", alignItems: "center" },
  empty: { flex: 1, backgroundColor: "#F9FAFB", justifyContent: "center", alignItems: "center", padding: 40 },
  emptyTitle: { color: "#111827", fontSize: 19, fontWeight: "700", marginTop: 14, marginBottom: 6 },
  emptyText: { color: "#6B7280", fontSize: 14, textAlign: "center", lineHeight: 21 },
  resetBtn: {
    marginTop: 18,
    backgroundColor: "#1B4A2F",
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: 12,
  },
  resetBtnText: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
  card: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "#E5E7EB",
    shadowColor: "#000",
    shadowOpacity: 0.04,
    shadowOffset: { width: 0, height: 1 },
    shadowRadius: 4,
    elevation: 2,
  },
  strip: { width: 5, alignSelf: "stretch" },
  cardBody: { flex: 1, padding: 14 },
  cardDisease: { color: "#111827", fontWeight: "700", fontSize: 15, marginBottom: 3 },
  cardMeta: { color: "#504c4c", fontSize: 12 },
  cardDate: { color: "#6B7280", fontSize: 12, marginTop: 4 },
  cardRight: { paddingRight: 14, alignItems: "center", gap: 4 },
  confidence: { color: "#1B4A2F", fontWeight: "700", fontSize: 14 },
});
