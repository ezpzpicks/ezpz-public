export default function CoverProbability({ value }: { value?: number | null }) {
  if (typeof value !== "number" || !(value > 0 && value < 1)) return null;
  return <span style={{ display: "block" }}>Cover Probability: {(100 * value).toFixed(1)}%</span>;
}
