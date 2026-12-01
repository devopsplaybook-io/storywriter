jest.mock("fs-extra", () => ({
  ...jest.requireActual("fs-extra"),
  readJson: jest.fn(),
}));

const fsMock = jest.requireMock("fs-extra") as {
  readJson: jest.Mock;
};

import { Config } from "./Config";

describe("Config", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.DATA_DIR;
    delete process.env.TMP_DIR;
    delete process.env.API_PORT;
    delete process.env.CORS_POLICY_ORIGIN;
    delete process.env.APPLICATION_TITLE;
    delete process.env.TRUST_PROXY;
    delete process.env.PASSWORD_MIN_LENGTH;
    delete process.env.LOGIN_CODE_ENABLED;
  });

  describe("constructor", () => {
    it("should set default values", () => {
      const config = new Config();
      expect(config.APPLICATION_TITLE).toBe("Storywriter");
      expect(config.API_PORT).toBe(8080);
      expect(config.DATABASE_TYPE).toBe("sqlite");
      // common-utils defaults to 1 hour; this app keeps a 30-day token because
      // it only renews the session when a page loads. The inherited cap stays
      // at 30 days, so the documented policy is 2592000 / 2592000.
      expect(config.JWT_VALIDITY_DURATION).toBe(2592000);
      expect(config.JWT_SESSION_MAX_DURATION).toBe(2592000);
      expect(config.LLM_API_URL).toBe(
        "https://api.deepseek.com/chat/completions",
      );
      expect(config.LLM_MODEL).toBe("deepseek-chat");
      expect(config.TRUST_PROXY).toBe(false);
      expect(config.PASSWORD_MIN_LENGTH).toBe(8);
      expect(config.CORS_POLICY_ORIGIN).toBe("");
      // Cross-device login with a code is opt-in.
      expect(config.LOGIN_CODE_ENABLED).toBe(false);
      // Import upload cap matches the archive uncompressed cap so any exported
      // backup can be re-imported.
      expect(config.IMPORT_MAX_UPLOAD_BYTES).toBe(200 * 1024 * 1024);
    });

    it("should read DATA_DIR from environment", () => {
      process.env.DATA_DIR = "/custom/data";
      const config = new Config();
      expect(config.DATA_DIR).toBe("/custom/data");
    });

    it("should default DATA_DIR to /data", () => {
      const config = new Config();
      expect(config.DATA_DIR).toBe("/data");
    });

    it("should read TMP_DIR from environment", () => {
      process.env.TMP_DIR = "/custom/tmp";
      const config = new Config();
      expect(config.TMP_DIR).toBe("/custom/tmp");
    });

    it("should default TMP_DIR to /tmp", () => {
      const config = new Config();
      expect(config.TMP_DIR).toBe("/tmp");
    });
  });

  describe("reload", () => {
    it("should load values from config file", async () => {
      fsMock.readJson.mockResolvedValueOnce({
        APPLICATION_TITLE: "My Storywriter",
        API_PORT: 9090,
        JWT_KEY: "my-secret-key",
        TRUST_PROXY: true,
        PASSWORD_MIN_LENGTH: 12,
        CORS_POLICY_ORIGIN: "https://a.example, https://b.example",
      });

      const config = new Config();
      await config.reload();

      expect(config.APPLICATION_TITLE).toBe("My Storywriter");
      expect(config.API_PORT).toBe(9090);
      expect(config.JWT_KEY).toBe("my-secret-key");
      expect(config.TRUST_PROXY).toBe(true);
      expect(config.PASSWORD_MIN_LENGTH).toBe(12);
      expect(config.CORS_POLICY_ORIGIN).toBe(
        "https://a.example, https://b.example",
      );
    });

    it("should use defaults for missing config values", async () => {
      fsMock.readJson.mockResolvedValueOnce({});

      const config = new Config();
      await config.reload();

      // Empty by default: AuthInit then loads (or first generates) the
      // signing key from the metadata table.
      expect(config.JWT_KEY).toBeDefined();
      expect(config.JWT_KEY).toBe("");
      expect(config.APPLICATION_TITLE).toBe("Storywriter");
      // reload() resets every registered field to its default first: the
      // re-registered token lifetime must survive it, not fall back to the
      // ConfigBase 1 hour; the cap matches the documented 2592000.
      expect(config.JWT_VALIDITY_DURATION).toBe(2592000);
      expect(config.JWT_SESSION_MAX_DURATION).toBe(2592000);
      expect(config.LOGIN_CODE_ENABLED).toBe(false);
    });

    it("should override config file values with environment variables", async () => {
      process.env.APPLICATION_TITLE = "Env Title";
      process.env.API_PORT = "3000";
      process.env.TRUST_PROXY = "true";
      process.env.PASSWORD_MIN_LENGTH = "10";
      process.env.CORS_POLICY_ORIGIN = "https://env.example";

      fsMock.readJson.mockResolvedValueOnce({
        APPLICATION_TITLE: "File Title",
        API_PORT: 8080,
        TRUST_PROXY: false,
        PASSWORD_MIN_LENGTH: 12,
        CORS_POLICY_ORIGIN: "https://file.example",
      });

      const config = new Config();
      await config.reload();

      expect(config.APPLICATION_TITLE).toBe("Env Title");
      expect(config.API_PORT).toBe(3000);
      expect(config.TRUST_PROXY).toBe(true);
      expect(config.PASSWORD_MIN_LENGTH).toBe(10);
      expect(config.CORS_POLICY_ORIGIN).toBe("https://env.example");
    });

    it("should enable login with a code from the environment", async () => {
      process.env.LOGIN_CODE_ENABLED = "true";
      fsMock.readJson.mockResolvedValueOnce({});

      const config = new Config();
      await config.reload();

      expect(config.LOGIN_CODE_ENABLED).toBe(true);
    });
  });
});
