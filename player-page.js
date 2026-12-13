(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var status = $('pl-status');
  var profileBox = $('pl-profile');
  var recoveryBox = $('pl-recovery');
  var codeResult = $('pl-code-result');
  var currentCode = '';

  function say(message, bad) {
    status.textContent = message;
    status.style.border = bad ? '1px solid #c65b5b' : '1px solid transparent';
  }

  function paint(profile) {
    $('pl-name').textContent = profile.nickname;
    $('pl-name-input').value = profile.nickname;
    $('pl-id').textContent = profile.id;
    $('pl-level').textContent = String(profile.level || 1);
    $('pl-xp').textContent = String(profile.xp || 0);
    profileBox.hidden = false;
    recoveryBox.hidden = false;
  }

  async function start() {
    try {
      var profile = await Player.init();
      paint(profile);
      say('Профиль готов. Он сохранён в облаке.');
    } catch (error) {
      say(error.message || 'Не удалось загрузить профиль. Попробуй обновить страницу.', true);
    }
  }

  $('pl-name-form').addEventListener('submit', async function (event) {
    event.preventDefault();
    var button = event.submitter;
    button.disabled = true;
    try {
      var profile = await Player.setNickname($('pl-name-input').value);
      paint(profile);
      say('Никнейм сохранён.');
    } catch (error) {
      say(error.message, true);
    } finally {
      button.disabled = false;
    }
  });

  $('pl-create-code').addEventListener('click', async function () {
    var button = this;
    button.disabled = true;
    try {
      var result = await Player.createRecoveryCode();
      currentCode = result.code;
      paint(result.profile);
      $('pl-code').textContent = currentCode;
      codeResult.hidden = false;
      say('Код создан. Сохрани его — повторно показать этот код не получится.');
    } catch (error) {
      say(error.message, true);
    } finally {
      button.disabled = false;
    }
  });

  $('pl-copy-code').addEventListener('click', async function () {
    if (!currentCode) return;
    try {
      await navigator.clipboard.writeText(currentCode);
      say('Код скопирован. Сохрани его в надёжном месте.');
    } catch (_) {
      say('Не удалось скопировать автоматически. Выдели и скопируй код вручную.', true);
    }
  });

  $('pl-restore-form').addEventListener('submit', async function (event) {
    event.preventDefault();
    var button = event.submitter;
    button.disabled = true;
    try {
      var profile = await Player.restore($('pl-restore-code').value);
      currentCode = '';
      codeResult.hidden = true;
      paint(profile);
      say('Профиль восстановлен на этом устройстве.');
      $('pl-restore-code').value = '';
    } catch (error) {
      say(error.message, true);
    } finally {
      button.disabled = false;
    }
  });

  start();
})();
