import { useEffect, useRef } from "react";
import { isProvisionalSessionId } from "../state";

/** Runs `reset` when another chat opens, but not when a new chat gets its real ID. */
export function useChatReset(id: string, epoch: number, revision: number, reset: () => void) {
  const previousScope = useRef({ id, epoch, revision });
  useEffect(() => {
    const previous = previousScope.current;
    previousScope.current = { id, epoch, revision };
    if (
      isProvisionalSessionId(previous.id) &&
      !isProvisionalSessionId(id) &&
      previous.epoch === epoch &&
      previous.revision === revision
    )
      return;
    reset();
  }, [id, epoch, revision]);
}
