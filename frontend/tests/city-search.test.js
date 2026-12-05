import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cityMatches } from '../static/gym-finder.js';

const cities = JSON.parse(readFileSync(new URL('../static/gym-cities.json', import.meta.url), 'utf8'));

test('the offline city catalogue accepts alternate spellings and joined compound names', () => {
  for (const [query, expected] of [
    ['Moscow', 'Москва'], ['Moskva', 'Москва'],
    ['Санкт   Петербург', 'Санкт-Петербург'], ['Санкт—Петербург', 'Санкт-Петербург'],
    ['St Petersburg', 'Санкт-Петербург'], ['Saint Petersburg', 'Санкт-Петербург'],
    ['Sankt Peterburg', 'Санкт-Петербург'], ['Rostov-na-Donu', 'Ростов-на-Дону'],
    ['NewYork', 'Нью-Йорк'],
    ['Астана', 'Астана'], ['Nur-Sultan', 'Астана'], ['Нур-Султан', 'Астана'],
    ['Алматы', 'Алматы'], ['Almaty', 'Алматы'], ['Алма-Ата', 'Алматы'],
  ]) {
    assert.equal(cities[cityMatches(cities, query)[0]]?.[0], expected, query);
  }
});

test('official city names win ties and suggestions keep distinct places with the same name', () => {
  const places = [['Москва', 'Moscow', 'RU'], ['Моску', 'Moskva', 'XX']];
  assert.deepEqual(cityMatches(places, 'moskva'), [1, 0]);
  assert.deepEqual(cityMatches(cities, 'Saint Petersburg').map(i => cities[i][2]), ['RU', 'US']);
  assert.deepEqual(cityMatches(cities, ' .— '), []);
});
