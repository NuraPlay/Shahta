/* Player System v1 — opt-in browser client.
   Include after the page markup: <script src="/player.js" defer></script>
   Then call Player.init() when the page needs the anonymous profile.
   Session credentials stay in an HttpOnly cookie; never copy them into localStorage. */
(function (window) {
  'use strict';
  if (window.Player) return;

  var current = null;

  async function request(action, data) {
    var response;
    try {
      response = await fetch('/api/player?action=' + encodeURIComponent(action), {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data || {})
      });
    } catch (_) {
      throw new Error('Не удалось связаться с сервером. Проверь интернет и попробуй ещё раз.');
    }

    var result;
    try { result = await response.json(); }
    catch (_) { throw new Error('Сервер вернул некорректный ответ.'); }

    if (!response.ok || !result.ok) {
      var messages = {
        player_session_required: 'Профиль не найден на этом устройстве.',
        recovery_code_not_found: 'Код восстановления не найден.',
        invalid_recovery_code: 'Проверь код восстановления.',
        too_many_attempts: 'Слишком много попыток. Попробуй позже.',
        nickname_must_be_2_to_20_characters: 'Никнейм: от 2 до 20 букв, цифр или символов _ . -.',
        player_service_unavailable: 'Сервис игрока временно недоступен.'
      };
      throw new Error(messages[result.error] || 'Не удалось выполнить операцию.');
    }
    if (result.profile) current = result.profile;
    return result;
  }

  window.Player = {
    init: async function () {
      return (await request('init')).profile;
    },
    me: async function () {
      return (await request('me')).profile;
    },
    setNickname: async function (nickname) {
      return (await request('nickname', { nickname: nickname })).profile;
    },
    createRecoveryCode: async function () {
      var result = await request('recovery');
      return { code: result.recoveryCode, profile: result.profile };
    },
    restore: async function (code) {
      return (await request('restore', { code: code })).profile;
    },
    loadSaves: async function () {
      return (await request('saves')).saves || {};
    },
    save: async function (key, value) {
      return await request('save', { key: key, value: value });
    },
    logout: async function () {
      await request('logout');
      current = null;
    },
    current: function () {
      return current ? Object.assign({}, current) : null;
    }
  };
})(window);
