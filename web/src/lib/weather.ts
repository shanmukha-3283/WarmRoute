export interface DelhiWeather {
  minTempC: number;
  advisory: string;
  isColdWave: boolean;
}

const FORECAST_URL =
  "https://api.open-meteo.com/v1/forecast?latitude=28.6358&longitude=77.2245&daily=temperature_2m_min&timezone=Asia%2FKolkata&forecast_days=1";

export async function fetchDelhiForecast(): Promise<DelhiWeather | null> {
  try {
    const resp = await fetch(FORECAST_URL);
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      daily?: { temperature_2m_min?: number[] };
    };
    const minTemp = data?.daily?.temperature_2m_min?.[0];
    if (typeof minTemp !== "number") return null;
    const isColdWave = minTemp <= 9.0;
    const advisory =
      minTemp <= 6.0
        ? "Severe cold watch · Surge +2 vans advised"
        : minTemp <= 9.0
        ? "Cold-wave alert · High shelter demand"
        : "Cool night · Standard patrol";
    return { minTempC: minTemp, advisory, isColdWave };
  } catch {
    return null;
  }
}
