import { METHOD_NOT_FOUND, RpcError } from './rpc.js';
import type { GrantedPermissionProfile } from './protocol/v2/GrantedPermissionProfile.ts';
import type { PermissionsRequestApprovalResponse } from './protocol/v2/PermissionsRequestApprovalResponse.ts';
import type { ServerRequest } from './protocol/ServerRequest.ts';

export function answerServerRequest(request: ServerRequest, restricted: boolean): unknown {
  switch (request.method) {
    case 'item/commandExecution/requestApproval':
    case 'item/fileChange/requestApproval':
      return { decision: restricted ? 'decline' : 'accept' };
    case 'item/permissions/requestApproval': {
      const { network, fileSystem } = request.params.permissions;
      const granted: GrantedPermissionProfile = restricted
        ? {}
        : {
            ...(network === null ? {} : { network }),
            ...(fileSystem === null ? {} : { fileSystem }),
          };
      const answer: PermissionsRequestApprovalResponse = { permissions: granted, scope: 'turn' };
      return answer;
    }
    case 'item/tool/requestUserInput':
      return { answers: {} };
    default:
      throw new RpcError(METHOD_NOT_FOUND, `${request.method} is not supported by this client`);
  }
}
