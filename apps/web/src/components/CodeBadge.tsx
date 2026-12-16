import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { contractLink } from "../lib/config";

/**
 * Which code the pot runs. When it is a release built and attested by the
 * repository's public build workflow (SEP-55), anyone can check that the
 * contract holding the family's money is the code in the repository.
 */
export function CodeBadge({ potId }: { potId: string }) {
  const code = useQuery({ queryKey: ["code", potId], queryFn: () => api.code(potId), staleTime: Infinity });
  if (!code.data?.wasmHash) return null;
  const tag = code.data.release?.split("/").pop();
  return (
    <p className={`code-badge small${code.data.release ? " verified" : ""}`} data-testid="code-badge">
      {code.data.release ? (
        <>
          <b>Verified build.</b> This pot runs the code from Carepot's public repository, built by GitHub at{" "}
          <a href={code.data.release} target="_blank" rel="noreferrer">
            release {tag}
          </a>
          . No one can change it, not even us.{" "}
        </>
      ) : (
        <>This pot's code can't be changed by anyone, not even us. </>
      )}
      <a href={contractLink(potId)} target="_blank" rel="noreferrer">
        See the contract on Stellar Expert
      </a>
    </p>
  );
}
