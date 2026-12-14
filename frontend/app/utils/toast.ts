import { type POSITION, useToast } from 'vue-toastification';

export function useToastSuccess(msg: string, position?: POSITION) {
  useToast().success(msg, position ? { position } : undefined);
}

export function useToastError(msg: string, position?: POSITION) {
  useToast().error(msg, position ? { position } : undefined);
}

export function useToastInfo(msg: string, position?: POSITION) {
  useToast().info(msg, position ? { position } : undefined);
}
