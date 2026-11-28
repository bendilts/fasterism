import { gpuDevice, gpuDrew, gpuFailed, gpuRefusedKernel, gpuRetry, gpuTries, gpuTrouble, gpuUsable, gpuWorking } from './gpu';

/** A device as far as gpu.ts asks of one: `lose` is the browser taking it away. */
function fakeDevice(): { readonly device: GPUDevice; readonly lose: (reason: string, message: string) => void; destroyed: boolean } {
  let lose: (info: { reason: string; message: string }) => void = () => undefined;
  const lost = new Promise<{ reason: string; message: string }>((resolve) => (lose = resolve));
  const made = {
    destroyed: false,
    lose: (reason: string, message: string) => lose({ reason, message }),
    device: {
      lost,
      destroy: () => {
        made.destroyed = true;
        lose({ reason: 'destroyed', message: '' });
      },
    } as unknown as GPUDevice,
  };
  return made;
}

/** What `navigator.gpu` is for a test: undefined for a browser without WebGPU. */
function browserGpu(requestAdapter: (() => Promise<unknown>) | undefined): void {
  Object.defineProperty(navigator, 'gpu', { configurable: true, value: requestAdapter && { requestAdapter } });
}

const adapterGiving = (device: () => Promise<GPUDevice>) => () => Promise.resolve({ limits: {}, requestDevice: device });

// jsdom has no WebGPU: what the browser answers is stood in for.
describe('what keeps live pictures off the GPU', () => {
  afterEach(async () => {
    browserGpu(undefined);
    await gpuRetry();
  });

  it('a browser without WebGPU: said, with nothing to try again', async () => {
    browserGpu(undefined);
    await gpuRetry();
    expect(gpuUsable()).toBe(false);
    expect(gpuTrouble()?.why).toContain('no WebGPU');
    expect(gpuTrouble()?.retry).toBe(false);
  });

  it('no adapter: said, and tried again it is used once the browser gives one', async () => {
    browserGpu(() => Promise.resolve(null));
    await gpuRetry();
    expect(gpuUsable()).toBe(false);
    expect(gpuTrouble()?.why).toContain('no adapter');
    expect(gpuTrouble()?.retry).toBe(true);

    const { device } = fakeDevice();
    browserGpu(adapterGiving(() => Promise.resolve(device)));
    const before = gpuTries();
    await gpuRetry();
    expect(gpuTrouble()).toBeUndefined();
    expect(gpuUsable()).toBe(true);
    expect(await gpuDevice()).toBe(device);
    // (the pictures on screen are drawn again)
    expect(gpuTries()).toBe(before + 1);
  });

  it('a device refused: what the browser said of it', async () => {
    browserGpu(adapterGiving(() => Promise.reject(new Error('limit too high'))));
    await gpuRetry();
    expect(gpuUsable()).toBe(false);
    expect(gpuTrouble()?.why).toContain('limit too high');
  });

  it('a drawing failed after the device was lost: both are said, and another device is asked for', async () => {
    const first = fakeDevice();
    const second = fakeDevice();
    const devices = [first.device, second.device];
    browserGpu(adapterGiving(() => Promise.resolve(devices.shift() ?? second.device)));
    await gpuRetry();
    expect(await gpuDevice()).toBe(first.device);

    first.lose('unknown', 'the GPU process crashed');
    await first.device.lost;
    await Promise.resolve();
    gpuFailed(new Error('the buffer is gone'));
    expect(gpuUsable()).toBe(false);
    expect(gpuTrouble()?.why).toContain('unknown: the GPU process crashed');
    expect(gpuTrouble()?.why).toContain('the buffer is gone');

    await gpuRetry();
    expect(gpuTrouble()).toBeUndefined();
    expect(await gpuDevice()).toBe(second.device);
  });

  it('trying again gives up the device there was, whose loss is then no news', async () => {
    const first = fakeDevice();
    const second = fakeDevice();
    const devices = [first.device, second.device];
    browserGpu(adapterGiving(() => Promise.resolve(devices.shift() ?? second.device)));
    await gpuRetry();
    await gpuDevice();
    gpuFailed(new Error('a pass failed'));
    await gpuRetry();
    await first.device.lost;
    await Promise.resolve();
    expect(first.destroyed).toBe(true);
    expect(await gpuDevice()).toBe(second.device);
    expect(gpuTrouble()).toBeUndefined();
  });

  it('working once a drawing has come from it, until one fails or the device is lost', async () => {
    const first = fakeDevice();
    browserGpu(adapterGiving(() => Promise.resolve(first.device)));
    await gpuRetry();
    await gpuDevice();
    expect(gpuWorking()).toBe(false);
    gpuDrew();
    expect(gpuWorking()).toBe(true);
    first.lose('unknown', '');
    await first.device.lost;
    await Promise.resolve();
    expect(gpuWorking()).toBe(false);
    gpuDrew();
    gpuFailed(new Error('a pass failed'));
    expect(gpuWorking()).toBe(false);
  });

  it('one kind of picture refused: said of that kind, unless all are off the GPU already', async () => {
    const { device } = fakeDevice();
    browserGpu(adapterGiving(() => Promise.resolve(device)));
    await gpuRetry();
    gpuRefusedKernel('pixelMath', 'unresolved identifier');
    expect(gpuTrouble()?.what).toContain('pixelMath');
    expect(gpuTrouble()?.why).toBe('unresolved identifier');
    expect(gpuUsable()).toBe(true);

    gpuFailed(new Error('worse'));
    gpuRefusedKernel('ghs', 'ignored');
    expect(gpuTrouble()?.why).toContain('worse');
  });
});
