import { http } from '@kit.NetworkKit';
import { util } from '@kit.ArkTS';
import { deviceInfo } from '@kit.BasicServicesKit';
import { OpenRum, Reply, RumOptions, Runtime } from './Core';

class HarmonyRuntime implements Runtime {
  model: string = deviceInfo.productModel;
  osVersion: string = deviceInfo.displayVersion;
  tablet: boolean = deviceInfo.deviceType === 'tablet';

  uuid(): string {
    return util.generateRandomUUID();
  }

  async send(url: string, key: string, body?: string): Promise<Reply> {
    const request = http.createHttp();
    try {
      const headers: Record<string, string> = {
        'X-OpenRUM-Key': key,
        'Content-Type': 'application/json'
      };
      const response = await request.request(url, {
        method: body === undefined ? http.RequestMethod.GET : http.RequestMethod.POST,
        header: headers,
        extraData: body,
        usingCache: false,
        connectTimeout: 3000,
        readTimeout: 5000,
        expectDataType: http.HttpDataType.STRING
      });
      const resultHeaders = response.header as Record<string, string>;
      const reply: Reply = {
        status: response.responseCode,
        body: String(response.result),
        retryAfter: Number(resultHeaders['retry-after'] ?? resultHeaders['Retry-After'])
      };
      return reply;
    } finally {
      request.destroy();
    }
  }
}

export function createRum(options: RumOptions): OpenRum {
  return new OpenRum(options, new HarmonyRuntime());
}
