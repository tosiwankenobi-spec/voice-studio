import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { getPaddleEnvironment } from "@/lib/paddle";
import {
  currentSubscription,
  paidPlanForProduct,
  type SubscriptionSummary,
} from "@/lib/plans";

const SUBSCRIPTION_COLUMNS =
  "paddle_subscription_id,paddle_customer_id,product_id,price_id,status,current_period_start,current_period_end,cancel_at_period_end,environment,created_at";

export function useSubscription() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const environment = getPaddleEnvironment();
  const queryKey = ["subscription", user?.id, environment] as const;
  const query = useQuery({
    queryKey,
    enabled: !!user,
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("subscriptions")
        .select(SUBSCRIPTION_COLUMNS)
        .eq("user_id", user!.id)
        .eq("environment", environment)
        .order("created_at", { ascending: false })
        .limit(10);
      if (error) throw error;
      return data as SubscriptionSummary[];
    },
  });

  useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel(`subscription-${user.id}-${environment}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "subscriptions",
          filter: `user_id=eq.${user.id}`,
        },
        () => void queryClient.invalidateQueries({ queryKey }),
      )
      .subscribe();
    return () => void supabase.removeChannel(channel);
  }, [user, environment, queryClient, queryKey]);

  const active = currentSubscription(query.data ?? []);
  const latest = query.data?.[0] ?? null;
  return {
    ...query,
    subscription: active,
    latest,
    plan: active ? paidPlanForProduct(active.product_id) : null,
    isActive: !!active,
    environment,
  };
}
