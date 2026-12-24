export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      account_plans: {
        Row: {
          created_at: string
          plan: string
          stripe_current_period_end: string | null
          stripe_customer_id: string | null
          stripe_status: string | null
          stripe_subscription_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          plan?: string
          stripe_current_period_end?: string | null
          stripe_customer_id?: string | null
          stripe_status?: string | null
          stripe_subscription_id?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          plan?: string
          stripe_current_period_end?: string | null
          stripe_customer_id?: string | null
          stripe_status?: string | null
          stripe_subscription_id?: string | null
          user_id?: string
        }
        Relationships: []
      }
      ad_projects: {
        Row: {
          created_at: string
          id: string
          product: NonNullable<Json>
          scenes: NonNullable<Json>
          settings: NonNullable<Json>
          source_url: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          product?: NonNullable<Json>
          scenes?: NonNullable<Json>
          settings?: NonNullable<Json>
          source_url?: string
          updated_at?: string
          user_id?: string
        }
        Update: {
          created_at?: string
          id?: string
          product?: NonNullable<Json>
          scenes?: NonNullable<Json>
          settings?: NonNullable<Json>
          source_url?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      brand_kits: {
        Row: {
          created_at: string
          cta: string
          font: string
          id: string
          intro_text: string
          logo_path: string | null
          outro_text: string
          primary_color: string
          secondary_color: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          cta?: string
          font?: string
          id?: string
          intro_text?: string
          logo_path?: string | null
          outro_text?: string
          primary_color?: string
          secondary_color?: string
          updated_at?: string
          user_id?: string
        }
        Update: {
          created_at?: string
          cta?: string
          font?: string
          id?: string
          intro_text?: string
          logo_path?: string | null
          outro_text?: string
          primary_color?: string
          secondary_color?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      clips: {
        Row: {
          alignment: Json | null
          created_at: string
          id: string
          script_id: string | null
          storage_path: string
          text: string
          user_id: string
          voice: string
        }
        ComputedFields: never
        Insert: {
          alignment?: Json | null
          created_at?: string
          id?: string
          script_id?: string | null
          storage_path: string
          text: string
          user_id?: string
          voice: string
        }
        Update: {
          alignment?: Json | null
          created_at?: string
          id?: string
          script_id?: string | null
          storage_path?: string
          text?: string
          user_id?: string
          voice?: string
        }
        Relationships: [
          {
            foreignKeyName: "clips_script_id_fkey"
            columns: ["script_id"]
            isOneToOne: false
            referencedRelation: "scripts"
            referencedColumns: ["id"]
          },
        ]
      }
      media: {
        Row: {
          created_at: string
          id: string
          kind: string
          prompt: string
          storage_path: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          kind: string
          prompt?: string
          storage_path: string
          user_id?: string
        }
        Update: {
          created_at?: string
          id?: string
          kind?: string
          prompt?: string
          storage_path?: string
          user_id?: string
        }
        Relationships: []
      }
      pronunciations: {
        Row: {
          created_at: string
          id: string
          say_as: string
          term: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          say_as: string
          term: string
          user_id?: string
        }
        Update: {
          created_at?: string
          id?: string
          say_as?: string
          term?: string
          user_id?: string
        }
        Relationships: []
      }
      push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          endpoint: string
          id: string
          last_notified_at: string | null
          p256dh: string
          updated_at: string
          user_agent: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          auth: string
          created_at?: string
          endpoint: string
          id?: string
          last_notified_at?: string | null
          p256dh: string
          updated_at?: string
          user_agent?: string | null
          user_id: string
        }
        Update: {
          auth?: string
          created_at?: string
          endpoint?: string
          id?: string
          last_notified_at?: string | null
          p256dh?: string
          updated_at?: string
          user_agent?: string | null
          user_id?: string
        }
        Relationships: []
      }
      review_comments: {
        Row: {
          at_seconds: number
          author_name: string
          body: string
          created_at: string
          id: string
          resolved: boolean
          review_id: string
        }
        ComputedFields: never
        Insert: {
          at_seconds: number
          author_name: string
          body: string
          created_at?: string
          id?: string
          resolved?: boolean
          review_id: string
        }
        Update: {
          at_seconds?: number
          author_name?: string
          body?: string
          created_at?: string
          id?: string
          resolved?: boolean
          review_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "review_comments_review_id_fkey"
            columns: ["review_id"]
            isOneToOne: false
            referencedRelation: "review_links"
            referencedColumns: ["id"]
          },
        ]
      }
      review_links: {
        Row: {
          active: boolean
          created_at: string
          id: string
          media_id: string
          title: string
          token: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          id?: string
          media_id: string
          title?: string
          token?: string
          user_id?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          id?: string
          media_id?: string
          title?: string
          token?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "review_links_media_id_fkey"
            columns: ["media_id"]
            isOneToOne: false
            referencedRelation: "media"
            referencedColumns: ["id"]
          },
        ]
      }
      script_takes: {
        Row: {
          alignment: Json | null
          chosen: boolean
          created_at: string
          id: string
          line_index: number
          line_text: string
          script_id: string
          settings: NonNullable<Json>
          storage_path: string
          user_id: string
          voice: string
        }
        ComputedFields: never
        Insert: {
          alignment?: Json | null
          chosen?: boolean
          created_at?: string
          id?: string
          line_index: number
          line_text: string
          script_id: string
          settings?: NonNullable<Json>
          storage_path: string
          user_id?: string
          voice: string
        }
        Update: {
          alignment?: Json | null
          chosen?: boolean
          created_at?: string
          id?: string
          line_index?: number
          line_text?: string
          script_id?: string
          settings?: NonNullable<Json>
          storage_path?: string
          user_id?: string
          voice?: string
        }
        Relationships: [
          {
            foreignKeyName: "script_takes_script_id_fkey"
            columns: ["script_id"]
            isOneToOne: false
            referencedRelation: "scripts"
            referencedColumns: ["id"]
          },
        ]
      }
      scripts: {
        Row: {
          content: string
          created_at: string
          id: string
          title: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          content?: string
          created_at?: string
          id?: string
          title?: string
          updated_at?: string
          user_id?: string
        }
        Update: {
          content?: string
          created_at?: string
          id?: string
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      series_templates: {
        Row: {
          captions: string
          created_at: string
          format: string
          id: string
          intro_text: string
          look: string
          name: string
          outro_text: string
          updated_at: string
          user_id: string
          voice_preset_id: string | null
        }
        ComputedFields: never
        Insert: {
          captions?: string
          created_at?: string
          format?: string
          id?: string
          intro_text?: string
          look?: string
          name: string
          outro_text?: string
          updated_at?: string
          user_id?: string
          voice_preset_id?: string | null
        }
        Update: {
          captions?: string
          created_at?: string
          format?: string
          id?: string
          intro_text?: string
          look?: string
          name?: string
          outro_text?: string
          updated_at?: string
          user_id?: string
          voice_preset_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "series_templates_voice_preset_id_fkey"
            columns: ["voice_preset_id"]
            isOneToOne: false
            referencedRelation: "voice_presets"
            referencedColumns: ["id"]
          },
        ]
      }
      stripe_customers: {
        Row: {
          created_at: string
          stripe_customer_id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          stripe_customer_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          stripe_customer_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      credit_grant_deductions: {
        Row: {
          created_at: string
          credits: number
          grant_id: string
          id: string
          refunded_at: string | null
          usage_event_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          credits: number
          grant_id: string
          id?: string
          refunded_at?: string | null
          usage_event_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          credits?: number
          grant_id?: string
          id?: string
          refunded_at?: string | null
          usage_event_id?: string
          user_id?: string
        }
        Relationships: []
      }
      credit_grants: {
        Row: {
          amount_total: number
          created_at: string
          credits: number
          currency: string
          environment: string
          expires_at: string
          id: string
          pack_id: string
          remaining_credits: number
          revoked_at: string | null
          stripe_payment_intent_id: string | null
          stripe_session_id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount_total: number
          created_at?: string
          credits: number
          currency: string
          environment?: string
          expires_at: string
          id?: string
          pack_id: string
          remaining_credits: number
          revoked_at?: string | null
          stripe_payment_intent_id?: string | null
          stripe_session_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          amount_total?: number
          created_at?: string
          credits?: number
          currency?: string
          environment?: string
          expires_at?: string
          id?: string
          pack_id?: string
          remaining_credits?: number
          revoked_at?: string | null
          stripe_payment_intent_id?: string | null
          stripe_session_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      subscriptions: {
        Row: {
          cancel_at_period_end: boolean
          created_at: string
          current_period_end: string | null
          current_period_start: string | null
          environment: string
          id: string
          paddle_customer_id: string | null
          paddle_subscription_id: string | null
          price_id: string
          product_id: string
          provider: string
          status: string
          stripe_customer_id: string | null
          stripe_subscription_id: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          cancel_at_period_end?: boolean
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          environment?: string
          id?: string
          paddle_customer_id?: string | null
          paddle_subscription_id?: string | null
          price_id: string
          product_id: string
          provider?: string
          status?: string
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          cancel_at_period_end?: boolean
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          environment?: string
          id?: string
          paddle_customer_id?: string | null
          paddle_subscription_id?: string | null
          price_id?: string
          product_id?: string
          provider?: string
          status?: string
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      usage_events: {
        Row: {
          created_at: string
          id: string
          kind: string
          units: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          kind: string
          units?: number
          user_id?: string
        }
        Update: {
          created_at?: string
          id?: string
          kind?: string
          units?: number
          user_id?: string
        }
        Relationships: []
      }
      video_drafts: {
        Row: {
          created_at: string
          id: string
          look: string
          revision: number
          scenes: NonNullable<Json>
          script: string
          settings: NonNullable<Json>
          title: string
          updated_at: string
          user_id: string
          voice: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          look?: string
          revision?: number
          scenes?: NonNullable<Json>
          script?: string
          settings?: NonNullable<Json>
          title?: string
          updated_at?: string
          user_id?: string
          voice?: string
        }
        Update: {
          created_at?: string
          id?: string
          look?: string
          revision?: number
          scenes?: NonNullable<Json>
          script?: string
          settings?: NonNullable<Json>
          title?: string
          updated_at?: string
          user_id?: string
          voice?: string
        }
        Relationships: []
      }
      voice_presets: {
        Row: {
          created_at: string
          id: string
          name: string
          style: string
          user_id: string
          voice: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          style?: string
          user_id?: string
          voice: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          style?: string
          user_id?: string
          voice?: string
        }
        Relationships: []
      }
      voice_clone_attestations: {
        Row: {
          attestation_text: string
          attestation_version: string
          consent_path: string | null
          created_at: string
          eleven_voice_id: string | null
          id: string
          speaker_name: string
          status: string
          updated_at: string
          user_id: string
          voice_row_id: string | null
        }
        ComputedFields: never
        Insert: {
          attestation_text: string
          attestation_version: string
          consent_path?: string | null
          created_at?: string
          eleven_voice_id?: string | null
          id?: string
          speaker_name: string
          status?: string
          updated_at?: string
          user_id: string
          voice_row_id?: string | null
        }
        Update: {
          attestation_text?: string
          attestation_version?: string
          consent_path?: string | null
          created_at?: string
          eleven_voice_id?: string | null
          id?: string
          speaker_name?: string
          status?: string
          updated_at?: string
          user_id?: string
          voice_row_id?: string | null
        }
        Relationships: []
      }
      voices: {
        Row: {
          consent_path: string | null
          consented_at: string | null
          created_at: string
          eleven_voice_id: string
          id: string
          name: string
          sample_path: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          consent_path?: string | null
          consented_at?: string | null
          created_at?: string
          eleven_voice_id: string
          id?: string
          name?: string
          sample_path?: string | null
          user_id?: string
        }
        Update: {
          consent_path?: string | null
          consented_at?: string | null
          created_at?: string
          eleven_voice_id?: string
          id?: string
          name?: string
          sample_path?: string | null
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      deduct_credit_grant: {
        Args: {
          p_credits: number
          p_grant_id: string
          p_usage_event_id: string
          p_user_id: string
        }
        Returns: boolean
      }
      has_active_subscription: {
        Args: { check_env?: string; user_uuid: string }
        Returns: boolean
      }
      patch_api_key: {
        Args: { p_key_id: string; p_patch: Json; p_row_id: string; p_user_id: string }
        Returns: boolean
      }
      prepend_api_key: {
        Args: {
          p_max_active: number
          p_max_stored: number
          p_record: Json
          p_user_id: string
        }
        Returns: string
      }
      refund_credit_grant_deduction: {
        Args: { p_deduction_id: string; p_user_id: string }
        Returns: boolean
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
