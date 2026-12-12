const clientToken = import.meta.env["VITE_PAYMENTS_CLIENT_TOKEN"] as string | undefined;

export type PaddleEnvironment = "sandbox" | "live";

type PaddleInstance = {
  Environment: { set: (environment: "sandbox" | "production") => void };
  Initialize: (options: { token: string }) => void;
  Checkout: { open: (options: Record<string, unknown>) => void };
};

declare global {
  interface Window {
    Paddle?: PaddleInstance;
  }
}

export function getPaddleEnvironment(): PaddleEnvironment {
  return clientToken?.startsWith("test_") ? "sandbox" : "live";
}

let paddleInitialized = false;

function configurePaddle() {
  if (!window.Paddle) throw new Error("Payments couldn't load. Please try again.");
  window.Paddle.Environment.set(getPaddleEnvironment() === "sandbox" ? "sandbox" : "production");
  window.Paddle.Initialize({ token: clientToken! });
  paddleInitialized = true;
}

export async function initializePaddle(): Promise<void> {
  if (paddleInitialized) return;
  if (!clientToken) throw new Error("Payments aren't available yet. Please try again later.");
  if (window.Paddle) {
    configurePaddle();
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://cdn.paddle.com/paddle/v2/paddle.js";
    script.dataset["vocalisPayments"] = "true";
    script.onload = () => {
      try {
        configurePaddle();
        resolve();
      } catch (error) {
        reject(error);
      }
    };
    script.onerror = () => reject(new Error("Payments couldn't load. Please check your connection."));
    document.head.appendChild(script);
  });
}
