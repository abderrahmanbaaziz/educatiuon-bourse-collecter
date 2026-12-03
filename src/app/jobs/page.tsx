import { JobSearchConsole } from "@/components/job-search-console";

export default function JobsPage() {
  return <>
    <header className="heading jobs-heading">
      <div><h1>Tech job search</h1><p>Find technical roles through Google Jobs, keep the direct application route, and separate international-friendly listings from uncertain ones.</p></div>
    </header>
    <JobSearchConsole />
  </>;
}
