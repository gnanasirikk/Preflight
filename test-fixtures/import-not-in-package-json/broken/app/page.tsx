import { format } from "date-fns";

export default function Page() {
  return <p>Today is {format(new Date(), "PPP")}</p>;
}
