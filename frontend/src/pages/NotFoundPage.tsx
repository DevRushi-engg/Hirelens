import { Link } from "react-router-dom";
import { Compass } from "lucide-react";
import { EmptyState } from "../components/EmptyState";

export default function NotFoundPage() {
  return (
    <div className="animate-fade-in">
      <EmptyState
        icon={<Compass className="h-5 w-5" strokeWidth={1.7} />}
        title="Page not found"
        description="That route does not exist in ShortlistOS. Head back to the roles workspace to keep screening."
        actions={
          <Link to="/" className="btn-primary">
            Back to roles
          </Link>
        }
      />
    </div>
  );
}
