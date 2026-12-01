const React = require('react');
const {
  cleanup,
  fireEvent,
  render,
} = require('@testing-library/react-native');
const { YearOfStudySelect } = require('../src/components/year-of-study-select');
const { yearOfStudyOptions } = require('../src/services/profile-customization');

afterEach(cleanup);

test.each(yearOfStudyOptions)('selecting %s returns the selected option', async (option) => {
  const onChange = jest.fn();
  const startingValue = yearOfStudyOptions.find((value) => value !== option);
  const view = await render(React.createElement(YearOfStudySelect, {
    value: startingValue,
    onChange,
  }));

  await fireEvent.press(view.getByRole('button', { name: 'Year of study' }));
  await fireEvent.press(view.getByRole('button', { name: option }));

  expect(onChange).toHaveBeenCalledWith(option);
  expect(view.queryByText(option)).toBeNull();
});
