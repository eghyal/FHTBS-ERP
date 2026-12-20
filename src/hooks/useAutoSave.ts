import { useState, useEffect, useRef } from "react";
import { get, set, del } from "idb-keyval";
import { useAuth } from "@/shared/contexts/AuthContext";
import { apiFetch } from "@/utils/api";

export function useAutoSave<T>(key: string, initialData: T) {
  const [data, setData] = useState<T>(initialData);
  const [isLoaded, setIsLoaded] = useState(false);
  const { user } = useAuth();
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const initialDataRef = useRef(initialData);
  initialDataRef.current = initialData;
  const username = user?.username;

  useEffect(() => {
    if (!username) return;
    const controller = new AbortController();
    setIsLoaded(false);
    setData(initialDataRef.current);
    const userKey = `draft_v2_${username}_${key}`;

    // First try loading from server for cross-device sync
    apiFetch(`/api/user-drafts/${key}`, { method: "GET", signal: controller.signal }, username)
      .then((res) => {
        if (controller.signal.aborted || res.aborted) return;
        if (res.ok && res.data?.data) {
          setData(res.data.data);
          set(userKey, res.data.data).catch(console.error); // Update local cache
          setIsLoaded(true);
        } else {
          // Fallback to local
          return get(userKey).then((savedData) => {
            if (controller.signal.aborted) return;
            if (savedData !== undefined) {
              setData(savedData);
            } else {
              setData(initialDataRef.current);
            }
            setIsLoaded(true);
          });
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        console.error("Failed to load draft from API, falling back to IDB", err);
        return get(userKey).then((savedData) => {
          if (controller.signal.aborted) return;
          if (savedData !== undefined) {
            setData(savedData);
          } else {
            setData(initialDataRef.current);
          }
          setIsLoaded(true);
        });
      });

    return () => {
      controller.abort();
    };
  }, [key, username]);

  useEffect(() => {
    if (!isLoaded || !username) return;

    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }

    // Auto-save after a short delay
    timeoutRef.current = setTimeout(() => {
      const userKey = `draft_v2_${username}_${key}`;
      set(userKey, data).catch(console.error);

      // Sync to server in background
      apiFetch(
        `/api/user-drafts/${key}`,
        {
          method: "POST",
          body: JSON.stringify({ data }),
        },
        username,
      ).catch((e) => console.warn("Failed to sync draft to server", e));
    }, 2500);

    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, [data, isLoaded, key, username]);

  const clearDraft = async (resetData: boolean = true) => {
    if (resetData) setData(initialDataRef.current);
    if (username) {
      const userKey = `draft_v2_${username}_${key}`;
      await del(userKey).catch(console.error);
      apiFetch(`/api/user-drafts/${key}`, { method: "DELETE" }, username).catch(console.warn);
    }
  };

  return { data, setData, isLoaded, clearDraft };
}
